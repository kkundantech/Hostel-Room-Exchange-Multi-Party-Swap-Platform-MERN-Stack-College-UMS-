const env = require('../config/env');
const { connectDatabase, disconnectDatabase } = require('../config/db');
const User = require('../models/User');
const AuthorizedIdentity = require('../models/AuthorizedIdentity');
const { ROLES } = require('../constants/roles');
const { ACCOUNT_STATUSES } = require('../constants/statuses');

async function provisionSuperAdmin() {
  await connectDatabase();

  const email = (process.env.SUPER_ADMIN_EMAIL || 'superadmin@hostel.edu').trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD || (env.isProduction ? null : 'Role@123');
  const staffId = (process.env.SUPER_ADMIN_ID || 'SA001').trim().toUpperCase();

  if (!password) {
    throw new Error('SUPER_ADMIN_PASSWORD environment variable is required in production.');
  }

  let user = await User.findOne({ email }).select('+password');
  if (!user) {
    user = new User({
      username: staffId,
      email,
      first_name: 'Super',
      last_name: 'Administrator',
      role: ROLES.SUPER_ADMIN,
      account_status: ACCOUNT_STATUSES.ACTIVE,
      is_active: true,
      is_staff: true,
    });
  } else {
    user.role = ROLES.SUPER_ADMIN;
    user.account_status = ACCOUNT_STATUSES.ACTIVE;
    user.is_active = true;
    user.is_staff = true;
  }
  user.password = password;
  await user.save();

  await AuthorizedIdentity.updateOne(
    { institution_id: staffId },
    {
      $set: {
        institution_id: staffId,
        full_name: 'Super Administrator',
        trusted_email: email,
        role: ROLES.SUPER_ADMIN,
        account_status: ACCOUNT_STATUSES.ACTIVE,
        user: user._id,
      },
    },
    { upsert: true }
  );

  console.log(`Super Admin provisioned: ${email} (${staffId})`);
  await disconnectDatabase();
}

if (require.main === module) {
  provisionSuperAdmin().catch((err) => {
    console.error('Failed to provision super admin:', err.message);
    process.exit(1);
  });
}

module.exports = provisionSuperAdmin;
