import Task from '../models/Task.js';

// @desc    Get task analytics for current user
// @route   GET /api/analytics
// @access  Private
const getAnalytics = async (req, res, next) => {
  try {
    const tasks = await Task.find({ createdBy: req.user._id });
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    const totalTasks = tasks.length;
    const pendingTasks = tasks.filter((t) => t.status === 'To do').length;
    const inProgressTasks = tasks.filter((t) => t.status === 'Doing').length;
    const completedTasks = tasks.filter((t) => t.status === 'Done').length;
    const highPriorityTasks = tasks.filter((t) => t.priority === 'High').length;
    const mediumPriorityTasks = tasks.filter((t) => t.priority === 'Medium').length;
    const lowPriorityTasks = tasks.filter((t) => t.priority === 'Low').length;

    const overdueTasks = tasks.filter((t) => {
      if (t.status === 'Done') return false;
      const due = new Date(t.dueDate);
      due.setHours(0, 0, 0, 0);
      return due < now;
    }).length;

    const completionRate =
      totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    res.status(200).json({
      summary: {
        totalTasks,
        pendingTasks,
        inProgressTasks,
        completedTasks,
        highPriorityTasks,
        overdueTasks,
        completionRate,
      },
      byStatus: [
        { name: 'To do', count: pendingTasks },
        { name: 'Doing', count: inProgressTasks },
        { name: 'Done', count: completedTasks },
      ],
      byPriority: [
        { name: 'Low', count: lowPriorityTasks },
        { name: 'Medium', count: mediumPriorityTasks },
        { name: 'High', count: highPriorityTasks },
      ],
    });
  } catch (error) {
    next(error);
  }
};

export { getAnalytics };
