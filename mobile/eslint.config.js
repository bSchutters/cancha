// Expo's flat config (React, React Native, TypeScript rules).
const expoConfig = require('eslint-config-expo/flat')

module.exports = [...expoConfig, { ignores: ['node_modules/**', '.expo/**', 'dist/**', 'web-build/**'] }]
