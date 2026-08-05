'use strict';

const mongoose = require('mongoose');
const Submission = require('../models/Submission');
const Exercise = require('../models/Exercise');
const User = require('../models/User');
const Group = require('../models/Group');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { toCsv } = require('../lib/text/csv');
const settings = require('../services/settings.service');
const { ROLES } = require('../config/constants');

const toObjectId = (value) => new mongoose.Types.ObjectId(String(value));
const round = (value, places = 2) => {
  const factor = 10 ** places;
  return Math.round((Number(value) || 0) * factor) / factor;
};

function applyLatePenalty(score, { submittedAt, dueAt, percentPerDay, allowLate }) {
  if (score === null || !dueAt || !submittedAt) return { score, daysLate: 0, penalty: 0 };
  const overdueMs = new Date(submittedAt).getTime() - new Date(dueAt).getTime();
  if (overdueMs <= 0) return { score, daysLate: 0, penalty: 0 };

  const daysLate = Math.ceil(overdueMs / 86_400_000);
  if (!allowLate) return { score: 0, daysLate, penalty: score };

  const deduction = Math.min(100, percentPerDay * daysLate);
  const adjusted = round(Math.max(0, score * (1 - deduction / 100)));
  return { score: adjusted, daysLate, penalty: round(score - adjusted) };
}

async function resolveCohort(query) {
  const filter = { role: ROLES.STUDENT, status: mongoose.trusted({ $ne: 'deleted' }) };

  if (query.group) {
    if (!mongoose.Types.ObjectId.isValid(String(query.group))) {
      throw ApiError.unprocessable('That is not a valid group id.', { code: 'INVALID_GROUP' });
    }
    const group = await Group.findById(query.group).select('name members');
    if (!group) throw ApiError.notFound('Group not found.', { code: 'GROUP_NOT_FOUND' });
    filter._id = mongoose.trusted({ $in: group.members.map(toObjectId) });
    return { filter, group: { id: String(group._id), name: group.name } };
  }

  return { filter, group: null };
}

async function buildGradebook(query) {
  const instance = await settings.getSettings();
  const percentPerDay = Number(instance.grading?.latePenaltyPercentPerDay) || 0;
  const treatMissingAsZero = String(query.missing || '') === 'zero';

  const { filter, group } = await resolveCohort(query);

  const exerciseFilter = { published: true };
  if (String(query.includeDrafts || '') === 'true') delete exerciseFilter.published;

  const [students, exercises] = await Promise.all([
    User.find(filter).select('name email studentId').sort({ name: 1 }).lean(),
    Exercise.find(exerciseFilter)
      .select('title slug order dueAt allowLateSubmissions stats.totalWeight')
      .sort({ order: 1, createdAt: 1 })
      .lean(),
  ]);

  if (students.length === 0 || exercises.length === 0) {
    return {
      group,
      exercises: exercises.map(shapeExercise),
      rows: [],
      summary: { students: students.length, exercises: exercises.length, classAverage: null },
      policy: { latePenaltyPercentPerDay: percentPerDay, treatMissingAsZero },
      generatedAt: new Date(),
    };
  }

  const best = await Submission.aggregate([
    {
      $match: {
        student: mongoose.trusted({ $in: students.map((student) => toObjectId(student._id)) }),
        exercise: mongoose.trusted({ $in: exercises.map((exercise) => toObjectId(exercise._id)) }),
      },
    },
    { $sort: { score: -1, createdAt: 1 } },
    {
      $group: {
        _id: { student: '$student', exercise: '$exercise' },
        score: { $first: '$score' },
        verifiedScore: { $first: '$verifiedScore' },
        submittedAt: { $first: '$createdAt' },
        revision: { $first: '$revision' },
        submissionId: { $first: '$_id' },
        attempts: { $sum: 1 },
        override: { $first: '$feedback.scoreOverride' },
      },
    },
  ]);

  const cells = new Map(best.map((entry) => [`${entry._id.student}:${entry._id.exercise}`, entry]));

  const rows = students.map((student) => {
    const scores = [];
    const byExercise = exercises.map((exercise) => {
      const entry = cells.get(`${student._id}:${exercise._id}`);

      if (!entry) {
        if (treatMissingAsZero) scores.push(0);
        return {
          exercise: String(exercise._id),
          score: null,
          attempts: 0,
          submittedAt: null,
          daysLate: 0,
          penalty: 0,
          submission: null,
          overridden: false,
        };
      }

      const overridden = entry.override !== null && entry.override !== undefined;
      const raw = overridden ? entry.override : entry.score;
      const adjusted = overridden
        ? { score: round(raw), daysLate: 0, penalty: 0 }
        : applyLatePenalty(round(raw), {
          submittedAt: entry.submittedAt,
          dueAt: exercise.dueAt,
          percentPerDay,
          allowLate: exercise.allowLateSubmissions !== false,
        });

      scores.push(adjusted.score);
      return {
        exercise: String(exercise._id),
        score: adjusted.score,
        rawScore: round(raw),
        verifiedScore: round(entry.verifiedScore),
        attempts: entry.attempts,
        submittedAt: entry.submittedAt,
        daysLate: adjusted.daysLate,
        penalty: adjusted.penalty,
        submission: String(entry.submissionId),
        revision: entry.revision,
        overridden,
      };
    });

    const completed = byExercise.filter((cell) => cell.score !== null).length;
    const average = scores.length > 0
      ? round(scores.reduce((total, value) => total + value, 0) / scores.length)
      : null;

    return {
      student: {
        id: String(student._id),
        name: student.name,
        email: student.email,
        studentId: student.studentId || null,
      },
      cells: byExercise,
      completed,
      average,
    };
  });

  const averages = rows.map((row) => row.average).filter((value) => value !== null);
  const classAverage = averages.length > 0
    ? round(averages.reduce((total, value) => total + value, 0) / averages.length)
    : null;

  const columns = exercises.map((exercise, index) => {
    const columnScores = rows
      .map((row) => row.cells[index].score)
      .filter((value) => value !== null);
    return {
      exercise: String(exercise._id),
      submitted: columnScores.length,
      average: columnScores.length
        ? round(columnScores.reduce((total, value) => total + value, 0) / columnScores.length)
        : null,
      solved: columnScores.filter((value) => value >= 100).length,
    };
  });

  return {
    group,
    exercises: exercises.map(shapeExercise),
    rows,
    columns,
    summary: {
      students: students.length,
      exercises: exercises.length,
      classAverage,
      submitted: rows.reduce((total, row) => total + row.completed, 0),
    },
    policy: { latePenaltyPercentPerDay: percentPerDay, treatMissingAsZero },
    generatedAt: new Date(),
  };
}

function shapeExercise(exercise) {
  return {
    id: String(exercise._id),
    title: exercise.title,
    slug: exercise.slug,
    dueAt: exercise.dueAt || null,
    allowLateSubmissions: exercise.allowLateSubmissions !== false,
    totalWeight: exercise.stats?.totalWeight || 0,
  };
}

const gradebook = asyncHandler(async (req, res) => ok(res, await buildGradebook(req.query)));

const gradebookCsv = asyncHandler(async (req, res) => {
  const table = await buildGradebook(req.query);

  const headers = ['name', 'email', 'studentId', ...table.exercises.map((exercise) => exercise.title), 'average'];
  const rows = table.rows.map((row) => [
    row.student.name,
    row.student.email,
    row.student.studentId || '',
    ...row.cells.map((cell) => (cell.score === null ? '' : String(cell.score))),
    row.average === null ? '' : String(row.average),
  ]);

  const filename = `gradebook-${new Date().toISOString().slice(0, 10)}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(toCsv(headers, rows));
});

module.exports = { gradebook, gradebookCsv, buildGradebook, applyLatePenalty };
