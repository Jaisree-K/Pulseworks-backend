import express from 'express';
import {
  getTasks,
  getActivities,
  getTaskById,
  createTask,
  updateTask,
  deleteTask,
  uploadAttachment,
  downloadAttachment,
  deleteAttachment,
} from '../controllers/taskController.js';
import { protect } from '../middleware/authMiddleware.js';
import { upload } from '../middleware/uploadMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/activities', getActivities);
router.route('/').get(getTasks).post(createTask);
router.route('/:id').get(getTaskById).put(updateTask).delete(deleteTask);

router.post('/:id/attachments', upload.single('file'), uploadAttachment);
router.get('/:id/attachments/:attachmentId', downloadAttachment);
router.delete('/:id/attachments/:attachmentId', deleteAttachment);

export default router;
