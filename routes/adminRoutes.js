import express from 'express';
import {
  getAllUsers,
  updateUserRole,
  deleteUser,
  getAllWorkspaceTasks,
} from '../controllers/adminController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);
router.use(authorize('admin'));

router.get('/users', getAllUsers);
router.patch('/users/:id/role', updateUserRole);
router.delete('/users/:id', deleteUser);
router.get('/tasks', getAllWorkspaceTasks);

export default router;
