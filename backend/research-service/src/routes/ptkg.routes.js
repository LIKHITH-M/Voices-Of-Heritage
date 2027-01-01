/**
 * research-service/src/routes/ptkg.routes.js
 *
 * Routes for PTKG graph data and operations:
 *   GET  /api/research/ptkg/:userId               -> Summary
 *   GET  /api/research/ptkg/:userId/graph         -> Full graph nodes and edges
 *   GET  /api/research/ptkg/:userId/preferences   -> Preference nodes
 *   POST /api/research/ptkg/:userId/build         -> Trigger rebuild
 */

const express = require('express');
const router = express.Router();
const ptkgController = require('../controllers/ptkg.controller');
const { requireSelfOrInternal } = require('../middleware/auth');

router.get('/:userId', requireSelfOrInternal('userId'), ptkgController.getSummary);
router.get('/:userId/graph', requireSelfOrInternal('userId'), ptkgController.getGraph);
router.get('/:userId/preferences', requireSelfOrInternal('userId'), ptkgController.getPreferences);
router.post('/:userId/build', requireSelfOrInternal('userId'), ptkgController.triggerBuild);

module.exports = router;

