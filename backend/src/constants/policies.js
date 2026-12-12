/**
 * Default campus PolicyRule definitions matching Django policies/services.py.
 */
const DEFAULT_POLICY_RULES = Object.freeze([
  {
    key: 'EXCHANGE_COOLING_OFF_DAYS',
    value: '30',
    value_type: 'INT',
    description: 'Minimum number of days a student must remain in an allocated bed before initiating an exchange.',
    is_active: true,
  },
  {
    key: 'REQUIRE_FEE_CLEARANCE',
    value: 'true',
    value_type: 'BOOL',
    description: 'Require verified tuition/hostel fee clearance before room exchange requests are allowed.',
    is_active: true,
  },
  {
    key: 'BLOCK_DISCIPLINARY_HOLD',
    value: 'true',
    value_type: 'BOOL',
    description: 'Block students carrying an active disciplinary hold from requesting or entering swaps.',
    is_active: true,
  },
  {
    key: 'MAX_CYCLE_LENGTH',
    value: '5',
    value_type: 'INT',
    description: 'Maximum number of participants allowed in a closed multi-party exchange cycle (2 to 5).',
    is_active: true,
  },
  {
    key: 'PROPOSAL_EXPIRY_HOURS',
    value: '48',
    value_type: 'INT',
    description: 'Hours before an unaccepted multi-party exchange proposal automatically expires.',
    is_active: true,
  },
  {
    key: 'REQUIRE_WARDEN_APPROVAL',
    value: 'true',
    value_type: 'BOOL',
    description: 'Require hostel warden authorization after unanimous student acceptance before bed swap execution.',
    is_active: true,
  },
  {
    key: 'ALLOW_CROSS_HOSTEL_SWAP',
    value: 'true',
    value_type: 'BOOL',
    description: 'Permit room swaps across different hostels within the same gender category.',
    is_active: true,
  },
  {
    key: 'ENFORCE_GENDER_RESTRICTION',
    value: 'true',
    value_type: 'BOOL',
    description: 'Strictly enforce gender/category isolation between BOYS and GIRLS hostel blocks.',
    is_active: true,
  },
]);

module.exports = {
  DEFAULT_POLICY_RULES,
};
