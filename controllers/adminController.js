import User from '../models/User.js';
import Task from '../models/Task.js';

// @desc    Get all users with task counts (Admin only)
// @route   GET /api/admin/users
// @access  Private/Admin
const getAllUsers = async (req, res, next) => {
  try {
    const users = await User.find().select('-password').sort({ createdAt: -1 });
    const taskCounts = await Task.aggregate([
      {
        $group: {
          _id: '$createdBy',
          totalTasks: { $sum: 1 },
          completedTasks: {
            $sum: { $cond: [{ $eq: ['$status', 'Done'] }, 1, 0] },
          },
        },
      },
    ]);

    const countMap = new Map();
    for (const item of taskCounts) {
      countMap.set(item._id.toString(), {
        totalTasks: item.totalTasks,
        completedTasks: item.completedTasks,
      });
    }

    const enrichedUsers = users.map((u) => {
      const counts = countMap.get(u._id.toString()) || { totalTasks: 0, completedTasks: 0 };
      return {
        _id: u._id,
        fullName: u.fullName,
        email: u.email,
        role: u.role,
        createdAt: u.createdAt,
        totalTasks: counts.totalTasks,
        completedTasks: counts.completedTasks,
      };
    });

    res.status(200).json({ users: enrichedUsers });
  } catch (error) {
    next(error);
  }
};

// @desc    Update a user's role (Admin only)
// @route   PATCH /api/admin/users/:id/role
// @access  Private/Admin
const updateUserRole = async (req, res, next) => {
  try {
    const { role } = req.body;
    if (!['user', 'admin'].includes(role)) {
      return res.status(400).json({ message: 'Role must be user or admin' });
    }

    if (req.params.id === req.user._id.toString() && role !== 'admin') {
      return res.status(400).json({ message: 'You cannot remove your own admin role' });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { role },
      { new: true, runValidators: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.status(200).json({
      message: `Updated ${user.fullName}'s role to ${role}`,
      user,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a user (Admin only)
// @route   DELETE /api/admin/users/:id
// @access  Private/Admin
const deleteUser = async (req, res, next) => {
  try {
    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ message: 'You cannot delete your own account from admin panel' });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    await Task.deleteMany({ createdBy: user._id });
    await user.deleteOne();

    res.status(200).json({ message: 'User and their tasks deleted successfully' });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all tasks across workspace + workspace stats (Admin only)
// @route   GET /api/admin/tasks
// @access  Private/Admin
const getAllWorkspaceTasks = async (req, res, next) => {
  try {
    const tasks = await Task.find()
      .populate('createdBy', 'fullName email role')
      .sort({ createdAt: -1 });

    const now = new Date();
    now.setHours(0, 0, 0, 0);

    const stats = {
      totalTasks: tasks.length,
      todo: tasks.filter((t) => t.status === 'To do').length,
      doing: tasks.filter((t) => t.status === 'Doing').length,
      done: tasks.filter((t) => t.status === 'Done').length,
      highPriority: tasks.filter((t) => t.priority === 'High').length,
      overdue: tasks.filter((t) => {
        if (t.status === 'Done') return false;
        const d = new Date(t.dueDate);
        d.setHours(0, 0, 0, 0);
        return d < now;
      }).length,
    };

    res.status(200).json({ tasks, stats });
  } catch (error) {
    next(error);
  }
};

export {
  getAllUsers,
  updateUserRole,
  deleteUser,
  getAllWorkspaceTasks,
};
