import fs from 'node:fs';
import path from 'node:path';
import Task from '../models/Task.js';
import Activity from '../models/Activity.js';
import { uploadsDir } from '../middleware/uploadMiddleware.js';

const PRIORITY_WEIGHT = {
  High: 3,
  Medium: 2,
  Low: 1,
};

const VALID_STATUSES = ['To do', 'Doing', 'Done'];
const VALID_PRIORITIES = ['Low', 'Medium', 'High'];

const validateTaskInput = ({ title, description, status, priority, dueDate }, isUpdate = false) => {
  if (!isUpdate || title !== undefined) {
    const trimmedTitle = typeof title === 'string' ? title.trim() : '';
    if (trimmedTitle.length < 3 || trimmedTitle.length > 120) {
      return 'Title must be 3-120 characters';
    }
  }

  if (description !== undefined && typeof description === 'string' && description.length > 2000) {
    return 'Description cannot exceed 2000 characters';
  }

  if (status !== undefined && !VALID_STATUSES.includes(status)) {
    return 'Status must be To do, Doing, or Done';
  }

  if (priority !== undefined && !VALID_PRIORITIES.includes(priority)) {
    return 'Priority must be Low, Medium, or High';
  }

  if (!isUpdate || dueDate !== undefined) {
    const parsedDate = new Date(dueDate);
    if (!dueDate || Number.isNaN(parsedDate.getTime())) {
      return 'Please provide a valid due date';
    }
  }

  return null;
};

const canAccessTask = (task, user) => {
  return task.createdBy.toString() === user._id.toString() || user.role === 'admin';
};

// @desc    Get tasks for current user with filtering, searching, sorting
// @route   GET /api/tasks
// @access  Private
const getTasks = async (req, res, next) => {
  try {
    const { status, search, sortBy = 'dueDate', order = 'asc' } = req.query;

    const query = { createdBy: req.user._id };

    if (status && status !== 'All' && VALID_STATUSES.includes(status)) {
      query.status = status;
    }

    if (search && search.trim()) {
      query.title = { $regex: search.trim(), $options: 'i' };
    }

    let tasks = await Task.find(query).sort({ createdAt: -1 });

    const dir = order === 'desc' ? -1 : 1;
    if (sortBy === 'priority') {
      tasks.sort((a, b) => (PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority]) * dir);
    } else if (sortBy === 'dueDate') {
      tasks.sort((a, b) => (new Date(a.dueDate) - new Date(b.dueDate)) * dir);
    } else if (sortBy === 'updatedAt') {
      tasks.sort((a, b) => (new Date(a.updatedAt) - new Date(b.updatedAt)) * dir);
    }

    res.status(200).json({ tasks });
  } catch (error) {
    next(error);
  }
};

// @desc    Get recent workspace activities for current user
// @route   GET /api/tasks/activities
// @access  Private
const getActivities = async (req, res, next) => {
  try {
    const query = req.user.role === 'admin' ? {} : { user: req.user._id };
    const activities = await Activity.find(query)
      .populate('user', 'fullName email')
      .sort({ createdAt: -1 })
      .limit(15);

    res.status(200).json({ activities });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single task by ID
// @route   GET /api/tasks/:id
// @access  Private
const getTaskById = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id).populate('createdBy', 'fullName email');

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (
      task.createdBy._id.toString() !== req.user._id.toString() &&
      req.user.role !== 'admin'
    ) {
      return res.status(403).json({ message: 'Not authorized to view this task' });
    }

    res.status(200).json({ task });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a new task
// @route   POST /api/tasks
// @access  Private
const createTask = async (req, res, next) => {
  try {
    const validationError = validateTaskInput(req.body, false);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const { title, description = '', status = 'To do', priority = 'Medium', dueDate } = req.body;

    const task = await Task.create({
      title: title.trim(),
      description: description.trim(),
      status,
      priority,
      dueDate: new Date(dueDate),
      createdBy: req.user._id,
    });

    await Activity.create({
      user: req.user._id,
      task: task._id,
      action: status === 'Done' ? 'completed' : 'created',
      message:
        status === 'Done'
          ? `Created and completed "${task.title}"`
          : `Created task "${task.title}"`,
    });

    res.status(201).json({
      message: 'Task created successfully',
      task,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update a task
// @route   PUT /api/tasks/:id
// @access  Private
const updateTask = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id);

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({ message: 'Not authorized to update this task' });
    }

    const validationError = validateTaskInput(req.body, true);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const previousStatus = task.status;
    const { title, description, status, priority, dueDate } = req.body;

    if (title !== undefined) task.title = title.trim();
    if (description !== undefined) task.description = description.trim();
    if (status !== undefined) task.status = status;
    if (priority !== undefined) task.priority = priority;
    if (dueDate !== undefined) task.dueDate = new Date(dueDate);

    await task.save();

    const becameDone = previousStatus !== 'Done' && task.status === 'Done';
    await Activity.create({
      user: req.user._id,
      task: task._id,
      action: becameDone ? 'completed' : 'updated',
      message: becameDone
        ? `Completed task "${task.title}"`
        : `Updated task "${task.title}" (${task.status})`,
    });

    res.status(200).json({
      message: 'Task updated successfully',
      task,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a task and its attachments
// @route   DELETE /api/tasks/:id
// @access  Private
const deleteTask = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id);

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({ message: 'Not authorized to delete this task' });
    }

    // Remove attachment files from disk
    for (const att of task.attachments) {
      const filePath = path.join(uploadsDir, att.filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    const taskTitle = task.title;
    await task.deleteOne();

    await Activity.create({
      user: req.user._id,
      action: 'deleted',
      message: `Deleted task "${taskTitle}"`,
    });

    res.status(200).json({ message: 'Task deleted successfully' });
  } catch (error) {
    next(error);
  }
};

// @desc    Upload attachment to a task
// @route   POST /api/tasks/:id/attachments
// @access  Private
const uploadAttachment = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id);

    if (!task) {
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(404).json({ message: 'Task not found' });
    }

    if (!canAccessTask(task, req.user)) {
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(403).json({ message: 'Not authorized to modify this task' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'Please select a PNG, JPG, JPEG, or PDF file to upload' });
    }

    const attachment = {
      filename: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      uploadedAt: new Date(),
    };

    task.attachments.push(attachment);
    await task.save();

    await Activity.create({
      user: req.user._id,
      task: task._id,
      action: 'attachment_added',
      message: `Attached "${req.file.originalname}" to "${task.title}"`,
    });

    res.status(201).json({
      message: 'Attachment uploaded successfully',
      task,
      attachment: task.attachments[task.attachments.length - 1],
    });
  } catch (error) {
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    next(error);
  }
};

// @desc    Download an attachment
// @route   GET /api/tasks/:id/attachments/:attachmentId
// @access  Private
const downloadAttachment = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id);

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({ message: 'Not authorized to access this attachment' });
    }

    const attachment = task.attachments.id(req.params.attachmentId);
    if (!attachment) {
      return res.status(404).json({ message: 'Attachment not found' });
    }

    const filePath = path.join(uploadsDir, attachment.filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Attachment file not found on server' });
    }

    res.download(filePath, attachment.originalName);
  } catch (error) {
    next(error);
  }
};

// @desc    Delete an attachment
// @route   DELETE /api/tasks/:id/attachments/:attachmentId
// @access  Private
const deleteAttachment = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id);

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (!canAccessTask(task, req.user)) {
      return res.status(403).json({ message: 'Not authorized to delete this attachment' });
    }

    const attachment = task.attachments.id(req.params.attachmentId);
    if (!attachment) {
      return res.status(404).json({ message: 'Attachment not found' });
    }

    const originalName = attachment.originalName;
    const filePath = path.join(uploadsDir, attachment.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    attachment.deleteOne();
    await task.save();

    await Activity.create({
      user: req.user._id,
      task: task._id,
      action: 'attachment_removed',
      message: `Removed "${originalName}" from "${task.title}"`,
    });

    res.status(200).json({
      message: 'Attachment deleted successfully',
      task,
    });
  } catch (error) {
    next(error);
  }
};

export {
  getTasks,
  getActivities,
  getTaskById,
  createTask,
  updateTask,
  deleteTask,
  uploadAttachment,
  downloadAttachment,
  deleteAttachment,
};
