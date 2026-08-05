'use strict';

const { ROLES } = require('../../src/config/constants');

const PEOPLE = [
  { name: 'System Administrator', email: 'admin@knjudge.local', role: ROLES.ADMIN },
  { name: 'Dr Maryam Rezaei', email: 'instructor@knjudge.local', role: ROLES.INSTRUCTOR },
  { name: 'Sina Kazemi', email: 'ta@knjudge.local', role: ROLES.TA },
];

const GIVEN = [
  'Dwin', 'Amir', 'Negin', 'Reza', 'Sara', 'Kian', 'Mahsa', 'Omid',
  'Leila', 'Arash', 'Tara', 'Farid', 'Roya', 'Nima', 'Shirin', 'Kaveh',
  'Elham', 'Babak', 'Yasmin', 'Hooman', 'Parisa', 'Siamak', 'Golnaz', 'Peyman',
  'Anahita', 'Kourosh', 'Setareh', 'Behnam', 'Nasrin', 'Ramin',
];

const FAMILY = [
  'Gharibi', 'Hosseini', 'Sharifi', 'Nouri', 'Ahmadi', 'Tehrani', 'Karimi', 'Sadeghi',
  'Moradi', 'Rahimi', 'Jafari', 'Ebrahimi', 'Alavi', 'Bahrami', 'Daryaei', 'Fazeli',
];

function cohort(size) {
  const students = [];

  for (let index = 0; index < size; index += 1) {
    const given = GIVEN[index % GIVEN.length];
    const family = FAMILY[Math.floor(index / GIVEN.length + index * 7) % FAMILY.length];
    const suffix = index >= GIVEN.length ? String(Math.floor(index / GIVEN.length) + 1) : '';

    students.push({
      name: `${given} ${family}`,
      email: `${given.toLowerCase()}${suffix}.${family.toLowerCase()}@student.knjudge.local`,
      role: ROLES.STUDENT,
      studentId: String(40_012_001 + index),
    });
  }

  return students;
}

module.exports = { PEOPLE, cohort };
