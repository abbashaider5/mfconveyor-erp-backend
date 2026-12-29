import { INQUIRY_PRIORITIES, INQUIRY_STATUSES } from '../constants/index.js';
import { sanitizeSearch } from './security.js';

export const OPEN_INQUIRY_STATUSES = [
  INQUIRY_STATUSES.NEW,
  INQUIRY_STATUSES.CONTACTED,
  INQUIRY_STATUSES.FOLLOW_UP_PENDING,
  INQUIRY_STATUSES.IN_PROGRESS,
];

export const CLOSED_INQUIRY_STATUSES = [
  INQUIRY_STATUSES.CLOSED_WON,
  INQUIRY_STATUSES.CLOSED_LOST,
];

const STATUS_SET = new Set(Object.values(INQUIRY_STATUSES));
const PRIORITY_SET = new Set(Object.values(INQUIRY_PRIORITIES));
const VIEW_SET = new Set(['open', 'closed', 'won', 'lost']);
const FOLLOW_UP_SET = new Set(['today', 'tomorrow', 'overdue']);
const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

export const isSafeObjectId = (value) => typeof value === 'string' && OBJECT_ID_RE.test(value);

const startOfDay = (date) => {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
};

const endOfDay = (date) => {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
};

const parseSafeDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const applyInquiryListFilters = (filter, query = {}) => {
  const status = STATUS_SET.has(query.status) ? query.status : null;
  const view = VIEW_SET.has(query.view) ? query.view : null;
  const priority = PRIORITY_SET.has(query.priority) ? query.priority : null;
  const followUp = FOLLOW_UP_SET.has(query.followUp) ? query.followUp : null;

  if (status) {
    filter.status = status;
  } else if (view === 'open') {
    filter.status = { $in: OPEN_INQUIRY_STATUSES };
  } else if (view === 'closed') {
    filter.status = { $in: CLOSED_INQUIRY_STATUSES };
  } else if (view === 'won') {
    filter.status = INQUIRY_STATUSES.CLOSED_WON;
  } else if (view === 'lost') {
    filter.status = INQUIRY_STATUSES.CLOSED_LOST;
  }

  if (priority) filter.priority = priority;

  if (followUp) {
    const todayStart = startOfDay(new Date());
    const todayEnd = endOfDay(new Date());
    const tomorrow = new Date(todayStart);
    tomorrow.setDate(tomorrow.getDate() + 1);

    if (followUp === 'today') {
      filter.nextFollowUpDate = { $gte: todayStart, $lte: todayEnd };
    } else if (followUp === 'tomorrow') {
      filter.nextFollowUpDate = { $gte: startOfDay(tomorrow), $lte: endOfDay(tomorrow) };
    } else {
      filter.nextFollowUpDate = { $lt: todayStart, $exists: true, $ne: null };
    }

    if (!filter.status) {
      filter.status = { $nin: CLOSED_INQUIRY_STATUSES };
    }
  }

  const dateFrom = parseSafeDate(query.dateFrom);
  const dateTo = parseSafeDate(query.dateTo);
  if (dateFrom || dateTo) {
    filter.createdAt = {};
    if (dateFrom) filter.createdAt.$gte = dateFrom;
    if (dateTo) filter.createdAt.$lte = dateTo;
  }

  const search = sanitizeSearch(query.search);
  if (search) filter.$text = { $search: search };

  return filter;
};
