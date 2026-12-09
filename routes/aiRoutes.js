import express from 'express';
import { summariseTask, askDocuments } from '../controllers/aiController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.post('/summarise', summariseTask);
router.post('/ask-documents', askDocuments);

export default router;
