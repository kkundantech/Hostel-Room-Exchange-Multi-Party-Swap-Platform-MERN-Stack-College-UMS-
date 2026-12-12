const ApiError = require('../utils/apiError');
const asyncHandler = require('../utils/asyncHandler');
const { paginateArray } = require('../utils/pagination');
const Notification = require('../models/Notification');

const listNotifications = asyncHandler(async (req, res) => {
  const list = await Notification.find({ recipient: req.user.id })
    .sort({ created_at: -1 })
    .limit(100);
  return res.status(200).json(paginateArray(list.map((n) => n.toJSON()), req));
});

const getUnreadCount = asyncHandler(async (req, res) => {
  const unread_count = await Notification.countDocuments({
    recipient: req.user.id,
    is_read: false,
  });
  return res.status(200).json({ unread_count });
});

const markAsRead = asyncHandler(async (req, res) => {
  const n = await Notification.findOneAndUpdate(
    { _id: req.params.id, recipient: req.user.id },
    { $set: { is_read: true } },
    { returnDocument: 'after' }
  );
  if (!n) throw new ApiError(404, 'Notification not found.');
  return res.status(200).json(n.toJSON());
});

const markAllAsRead = asyncHandler(async (req, res) => {
  const resUpdate = await Notification.updateMany(
    { recipient: req.user.id, is_read: false },
    { $set: { is_read: true } }
  );
  return res.status(200).json({ detail: 'All notifications marked as read.', updated: resUpdate.modifiedCount });
});

module.exports = {
  listNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
};
