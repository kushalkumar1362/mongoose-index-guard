const mongoose = require('mongoose');
const { guardAllTests } = require('mongoose-index-guard/jest');

guardAllTests(mongoose, { ignore: ['settings'] });
