const { z } = require('zod');

function isStrongPassword(val, minLen) {
  if (typeof val !== 'string' || val.length < minLen) return false;
  return /[A-Z]/.test(val) && /[a-z]/.test(val) && /\d/.test(val);
}

const password8Schema = z
  .string({ required_error: 'Password is required.' })
  .refine(
    (v) => isStrongPassword(v, 8),
    'Password must be at least 8 characters and include uppercase, lowercase, and numeric characters.'
  );

const password12Schema = z
  .string({ required_error: 'Password is required.' })
  .refine(
    (v) => isStrongPassword(v, 12),
    'Password must be at least 12 characters and include uppercase, lowercase, and numeric characters.'
  );

const loginSchema = z
  .object({
    identifier: z.string().trim().optional(),
    email: z.string().trim().optional(),
    username: z.string().trim().optional(),
    registration_number: z.string().trim().optional(),
    password: z.string({ required_error: 'Password is required.' }).min(1, 'Password is required.'),
    portal: z.string().trim().optional(),
  })
  .refine(
    (data) => Boolean(data.identifier || data.email || data.username || data.registration_number),
    {
      message: 'Please provide an email, registration number, or staff ID.',
      path: ['identifier'],
    }
  );

const refreshSchema = z.object({
  refresh: z.string({ required_error: 'Refresh token is required.' }).min(10, 'Invalid refresh token.'),
});

const changePasswordSchema = z
  .object({
    current_password: z.string().optional(),
    old_password: z.string().optional(),
    new_password: password8Schema,
    confirm_password: z.string().optional(),
  })
  .refine((d) => Boolean(d.current_password || d.old_password), {
    message: 'Current password is required.',
    path: ['current_password'],
  })
  .refine((d) => !d.confirm_password || d.new_password === d.confirm_password, {
    message: 'Passwords do not match.',
    path: ['confirm_password'],
  });

const activationRequestSchema = z.object({
  institution_id: z.string().trim().min(2, 'Registration No. or Staff ID is required.'),
  email: z.string().trim().email('Valid institutional email is required.'),
});

const activationVerifySchema = z.object({
  identifier: z.string().trim().min(2, 'Identifier is required.'),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code.'),
});

const activationSetPasswordSchema = z
  .object({
    identifier: z.string().trim().min(2, 'Identifier is required.'),
    verification_token: z.string().trim().min(10, 'Verification token is required.'),
    password: password8Schema,
    confirm_password: z.string({ required_error: 'Password confirmation is required.' }),
  })
  .refine((d) => d.password === d.confirm_password, {
    message: 'Passwords do not match.',
    path: ['confirm_password'],
  });

const studentSignupRequestSchema = z.object({
  registration_number: z
    .string()
    .trim()
    .toUpperCase()
    .min(6, 'University Registration Number is required.')
    .max(20),
  email: z.string().trim().email('Valid institutional email is required.'),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional().default('MALE'),
});

const studentSignupVerifySchema = z.object({
  registration_number: z.string().trim().min(4),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code.'),
});

const studentSignupCompleteSchema = z
  .object({
    registration_number: z.string().trim().min(4),
    verification_token: z.string().trim().min(10),
    password: password12Schema,
    confirm_password: z.string(),
  })
  .refine((d) => d.password === d.confirm_password, {
    message: 'Passwords do not match.',
    path: ['confirm_password'],
  });

const wardenSignupRequestSchema = z.object({
  warden_id: z.string().trim().min(2, 'Warden Staff ID is required.'),
  email: z.string().trim().email('Valid institutional email is required.'),
});

const wardenSignupVerifySchema = z.object({
  warden_id: z.string().trim().min(2),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code.'),
});

const wardenSignupCompleteSchema = z
  .object({
    warden_id: z.string().trim().min(2),
    verification_token: z.string().trim().min(10),
    password: password12Schema,
    confirm_password: z.string(),
  })
  .refine((d) => d.password === d.confirm_password, {
    message: 'Passwords do not match.',
    path: ['confirm_password'],
  });

const passwordResetRequestSchema = z.object({
  identifier: z.string().trim().min(2, 'Registration Number, Staff ID, or Email is required.'),
});

const passwordResetVerifySchema = z.object({
  identifier: z.string().trim().min(2),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code.'),
});

const passwordResetCompleteSchema = z
  .object({
    identifier: z.string().trim().min(2),
    verification_token: z.string().trim().min(10),
    new_password: password12Schema,
    confirm_password: z.string(),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    message: 'Passwords do not match.',
    path: ['confirm_password'],
  });

module.exports = {
  isStrongPassword,
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  activationRequestSchema,
  activationVerifySchema,
  activationSetPasswordSchema,
  studentSignupRequestSchema,
  studentSignupVerifySchema,
  studentSignupCompleteSchema,
  wardenSignupRequestSchema,
  wardenSignupVerifySchema,
  wardenSignupCompleteSchema,
  passwordResetRequestSchema,
  passwordResetVerifySchema,
  passwordResetCompleteSchema,
};
