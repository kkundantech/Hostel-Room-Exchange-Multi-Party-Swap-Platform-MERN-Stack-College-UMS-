const { connectDatabase, disconnectDatabase } = require('../config/db');
require('../models');
const Hostel = require('../models/Hostel');
const User = require('../models/User');
const ExchangeRequest = require('../models/ExchangeRequest');
const RoomAllocation = require('../models/RoomAllocation');
const { runMatching } = require('../services/matching.service');
const { respondToProposal } = require('../services/proposal.service');
const { REQUEST_STATUSES } = require('../constants/statuses');

/**
 * Populate a live 4-way cycle pipeline on seeded demo accounts (student1..4)
 * for instant matching & approval queue demonstrations.
 */
async function activateFullPipeline() {
  await connectDatabase();
  const bh1 = await Hostel.findOne({ code: 'BH1' });
  const emails = ['student1@hostel.edu', 'student2@hostel.edu', 'student3@hostel.edu', 'student4@hostel.edu'];
  const users = await User.find({ email: { $in: emails } });

  if (!bh1 || users.length < 4) {
    throw new Error('Seed demo data first (npm run seed) before running activate:pipeline.');
  }

  for (const u of users) {
    const existing = await ExchangeRequest.findOne({
      student: u._id,
      status: { $in: [REQUEST_STATUSES.OPEN, REQUEST_STATUSES.MATCHED] },
    });
    if (!existing) {
      const alloc = await RoomAllocation.findOne({ student: u._id, is_active: true });
      if (alloc) {
        await ExchangeRequest.create({
          student: u._id,
          current_bed: alloc.bed,
          preferred_hostel: bh1._id,
          reason: 'Demo 4-way rotation cycle pipeline',
          status: REQUEST_STATUSES.OPEN,
        });
      }
    }
  }

  const admin = await User.findOne({ role: 'HOSTEL_ADMIN' });
  const matchRes = await runMatching({ maxCycleLength: 5, actor: admin });
  console.log(`Matching executed: ${matchRes.proposals_created} proposal(s) created.`);

  if (matchRes.proposals?.length > 0) {
    const propId = matchRes.proposals[0].id;
    for (const u of users) {
      await respondToProposal({ proposalId: propId, user: u, accepted: true, comments: 'Demo auto-accepted' });
    }
    console.log(`All 4 students accepted proposal ${propId} -> now PENDING_APPROVAL in Warden Queue.`);
  }

  await disconnectDatabase();
}

if (require.main === module) {
  activateFullPipeline().catch((err) => {
    console.error('Pipeline activation failed:', err.message);
    process.exit(1);
  });
}

module.exports = activateFullPipeline;
