const mongoose = require('mongoose');
const ApiError = require('../utils/apiError');
const Hostel = require('../models/Hostel');
const AuthorizedWarden = require('../models/AuthorizedWarden');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const WardenProfile = require('../models/WardenProfile');

async function resolveHostelsFromInputs(hostelInputs = []) {
  if (!Array.isArray(hostelInputs) || hostelInputs.length === 0) {
    return [];
  }
  const objectIds = [];
  const codes = [];
  for (const val of hostelInputs) {
    const str = String(val || '').trim();
    if (!str) continue;
    if (mongoose.Types.ObjectId.isValid(str)) {
      objectIds.push(str);
    } else {
      codes.push(str.toUpperCase());
    }
  }

  const hostels = await Hostel.find({
    $or: [
      ...(objectIds.length ? [{ _id: { $in: objectIds } }] : []),
      ...(codes.length ? [{ code: { $in: codes } }] : []),
    ],
  });

  // Auto-provision BH1/GH1 style placeholders only when code wasn't resolved yet?
  // Mirror Django behavior cleanly: only match existing hostels or auto-create if known code format.
  return hostels;
}

async function getHostelAssignedWarden(hostelDoc) {
  if (!hostelDoc) return null;
  const hId = hostelDoc._id;
  const hCode = hostelDoc.code;

  const aw = await AuthorizedWarden.findOne({
    assigned_hostels: hId,
    authorization_status: 'ACTIVE',
    role: 'WARDEN',
  });
  if (aw) {
    return {
      warden_id: aw.warden_id,
      name: aw.full_name || aw.email,
      email: aw.email,
      source: 'AuthorizedWarden',
    };
  }

  const ai = await AuthorizedIdentity.findOne({
    role: 'WARDEN',
    account_status: { $in: ['INVITED', 'PENDING_VERIFICATION', 'ACTIVE'] },
    assigned_hostel_ids: { $in: [String(hId), hCode] },
  });
  if (ai) {
    return {
      warden_id: ai.institution_id,
      name: ai.full_name || ai.trusted_email,
      email: ai.trusted_email,
      source: 'AuthorizedIdentity',
    };
  }

  const wp = await WardenProfile.findOne({ assigned_hostels: hId }).populate('user');
  if (wp && wp.user && wp.user.role === 'WARDEN' && wp.user.account_status === 'ACTIVE') {
    return {
      warden_id: wp.employee_id,
      name: `${wp.user.first_name || ''} ${wp.user.last_name || ''}`.trim() || wp.user.email,
      email: wp.user.email,
      source: 'WardenProfile',
    };
  }

  return null;
}

async function assertSingleWardenPerHostel({
  hostels = [],
  role = 'WARDEN',
  excludeWardenId = null,
  excludeEmail = null,
}) {
  if (role !== 'WARDEN' || !hostels.length) {
    return;
  }

  const cleanExcludeId = excludeWardenId ? String(excludeWardenId).toUpperCase() : null;
  const cleanExcludeEmail = excludeEmail ? String(excludeEmail).toLowerCase() : null;

  for (const h of hostels) {
    const existing = await getHostelAssignedWarden(h);
    if (!existing) continue;

    const sameWarden =
      (cleanExcludeId && existing.warden_id === cleanExcludeId) ||
      (cleanExcludeEmail && existing.email.toLowerCase() === cleanExcludeEmail);

    if (!sameWarden) {
      throw new ApiError(
        400,
        `Hostel ${h.code} (${h.name}) is already assigned to Warden ${existing.name} (${existing.warden_id}). Each hostel can only have one warden. Unassign the existing warden first.`,
        {
          assigned_hostels: [
            `Hostel ${h.code} is already assigned to Warden ${existing.name} (${existing.warden_id}).`,
          ],
        }
      );
    }
  }
}

module.exports = {
  resolveHostelsFromInputs,
  getHostelAssignedWarden,
  assertSingleWardenPerHostel,
};
