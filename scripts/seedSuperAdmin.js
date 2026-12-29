import dotenv from 'dotenv';
import mongoose from 'mongoose';
import speakeasy from 'speakeasy';
import config from '../src/config/index.js';
import { User, Department, AuthenticatorConfig } from '../src/models/index.js';
import { ROLES } from '../src/constants/index.js';
import { encryptSecret } from '../src/utils/encryption.js';

dotenv.config();

const departments = [
  { name: 'Sales', code: 'SALES', description: 'Sales and business development' },
  { name: 'IT', code: 'IT', description: 'Information Technology' },
  { name: 'Marketing', code: 'MKT', description: 'Marketing and campaigns' },
  { name: 'Support', code: 'SUP', description: 'Customer support' },
  { name: 'Finance', code: 'FIN', description: 'Finance and accounting' },
  { name: 'HR', code: 'HR', description: 'Human Resources' },
];

const seed = async () => {
  try {
    if (!config.superAdmin.password) {
      throw new Error('SUPER_ADMIN_PASSWORD is required to seed the Super Admin account');
    }

    await mongoose.connect(config.mongodbUri);
    console.log('Connected to MongoDB');

    for (const dept of departments) {
      await Department.findOneAndUpdate(
        { code: dept.code },
        dept,
        { upsert: true, new: true }
      );
      console.log(`Department seeded: ${dept.name}`);
    }

    const existingSuperAdmin = await User.findOne({ role: ROLES.SUPER_ADMIN }).select('+password');
    if (existingSuperAdmin) {
      existingSuperAdmin.email = config.superAdmin.email;
      existingSuperAdmin.username = config.superAdmin.username;
      existingSuperAdmin.password = config.superAdmin.password;
      existingSuperAdmin.isLocked = false;
      existingSuperAdmin.isActive = true;
      await existingSuperAdmin.save();
      await AuthenticatorConfig.deleteMany({ user: existingSuperAdmin._id });
      console.log('Super Admin updated from environment configuration.');
      console.log('Old authenticator removed. Complete TOTP setup on next login.');
      process.exit(0);
    }

    const superAdmin = await User.create({
      name: 'Super Admin',
      email: config.superAdmin.email,
      username: config.superAdmin.username,
      password: config.superAdmin.password,
      role: ROLES.SUPER_ADMIN,
      isActive: true,
    });

    const secret = speakeasy.generateSecret({ name: `MF Conveyor (${config.superAdmin.username})` });

    await AuthenticatorConfig.create({
      user: superAdmin._id,
      secret: encryptSecret(secret.base32),
      isEnabled: false,
    });

    console.log('Super Admin seeded successfully.');
    console.log('Complete authenticator setup on first login. Secrets are not printed.');

    process.exit(0);
  } catch (error) {
    console.error('Seed failed:', error.message);
    process.exit(1);
  }
};

seed();
