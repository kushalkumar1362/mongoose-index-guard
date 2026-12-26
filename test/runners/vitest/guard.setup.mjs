import mongoose from 'mongoose';
import { guardAllTests } from 'mongoose-index-guard/vitest';

guardAllTests(mongoose, { ignore: ['settings'] });
