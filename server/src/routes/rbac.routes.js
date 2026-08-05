'use strict';

const express = require('express');
const roles = require('../controllers/role.controller');
const people = require('../controllers/people.controller');
const groups = require('../controllers/group.controller');
const { authenticate, requirePermission } = require('../middleware/auth');
const { multipart } = require('../lib/http/multipart');
const { uploadLimiter } = require('../middleware/rateLimit');


const router = express.Router();

const roleRouter = express.Router();
roleRouter.get('/catalogue', authenticate, requirePermission('role:read'), roles.catalogue);
roleRouter.get('/', authenticate, requirePermission('role:read'), roles.list);
roleRouter.get('/:key', authenticate, requirePermission('role:read'), roles.getOne);
roleRouter.post('/', authenticate, requirePermission('role:manage'), roles.create);
roleRouter.patch('/:key', authenticate, requirePermission('role:manage'), roles.update);
roleRouter.delete('/:key', authenticate, requirePermission('role:manage'), roles.remove);

const peopleRouter = express.Router();

peopleRouter.get('/invitations/:token/preview', people.previewInvitation);

peopleRouter.get('/invitations', authenticate, requirePermission('user:invite'), people.listInvitations);
peopleRouter.post('/invitations', authenticate, requirePermission('user:invite'), people.invite);
peopleRouter.delete('/invitations/:id', authenticate, requirePermission('user:invite'), people.revokeInvitation);

peopleRouter.post(
  '/import',
  authenticate,
  requirePermission('user:import'),
  uploadLimiter,
  multipart({ maxFiles: 1, maxFileSize: 2 * 1024 * 1024 }),
  people.importUsers,
);

peopleRouter.get('/', authenticate, requirePermission('user:read'), people.list);
peopleRouter.post('/', authenticate, requirePermission('user:create'), people.create);
peopleRouter.get('/:id', authenticate, requirePermission('user:read'), people.getOne);
peopleRouter.patch('/:id', authenticate, requirePermission('user:update'), people.update);
peopleRouter.patch('/:id/role', authenticate, requirePermission('user:role'), people.setRole);
peopleRouter.patch('/:id/status', authenticate, requirePermission('user:status'), people.setStatus);
peopleRouter.post('/:id/reset-password', authenticate, requirePermission('user:update'), people.resetPassword);
peopleRouter.delete('/:id', authenticate, requirePermission('user:delete'), people.remove);

const groupRouter = express.Router();
groupRouter.get('/mine', authenticate, groups.mine);
groupRouter.post('/join', authenticate, groups.join);
groupRouter.get('/', authenticate, requirePermission('group:read'), groups.list);
groupRouter.get('/:id', authenticate, requirePermission('group:read'), groups.getOne);
groupRouter.post('/', authenticate, requirePermission('group:manage'), groups.create);
groupRouter.patch('/:id', authenticate, requirePermission('group:manage'), groups.update);
groupRouter.delete('/:id', authenticate, requirePermission('group:manage'), groups.remove);
groupRouter.post('/:id/members', authenticate, requirePermission('group:manage'), groups.addMembers);
groupRouter.delete('/:id/members/:userId', authenticate, requirePermission('group:manage'), groups.removeMember);
groupRouter.put('/:id/exercises', authenticate, requirePermission('group:manage'), groups.setExercises);

router.use('/roles', roleRouter);
router.use('/people', peopleRouter);
router.use('/groups', groupRouter);

module.exports = router;
