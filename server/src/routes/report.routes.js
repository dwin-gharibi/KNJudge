'use strict';

const express = require('express');
const controller = require('../controllers/report.controller');
const gradebook = require('../controllers/gradebook.controller');
const { authenticate, requireStaff, requirePermission } = require('../middleware/auth');

const router = express.Router();


router.get('/public-stats', controller.publicStats);
router.get('/exercises', authenticate, requireStaff, controller.exercisesReport);
router.get('/submissions', authenticate, requireStaff, controller.submissionsReport);
router.get('/users', authenticate, requireStaff, controller.usersReport);

router.get('/gradebook', authenticate, requirePermission('gradebook:read'), gradebook.gradebook);
router.get('/gradebook.csv', authenticate, requirePermission('gradebook:export'), gradebook.gradebookCsv);

router.get('/leaderboard', authenticate, controller.leaderboard);
router.get('/me', authenticate, controller.myReport);

module.exports = router;
