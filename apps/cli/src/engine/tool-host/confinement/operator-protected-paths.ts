/** Fixed operator-relative paths shared by the confinement policy and its evidence. */
export const OPERATOR_CREDENTIAL_DIRECTORIES = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.terraform.d',
  '.password-store',
  '.relavium',
  '.config/gcloud',
  '.config/gh',
  '.config/op',
  '.config/gnupg',
  '.local/share/keyrings',
  '.config/google-chrome',
  '.mozilla',
  'Library/Keychains',
  'Library/Cookies',
  'Library/Safari',
  'Library/Messages',
  'Library/Mail',
  'Library/Application Support/Google/Chrome',
];
export const OPERATOR_CREDENTIAL_FILES = [
  '.netrc',
  '.pypirc',
  '.git-credentials',
  '.config/git/credentials',
  '.pgpass',
  '.dockercfg',
  '.terraformrc',
  '.envrc',
];
export const OPERATOR_CREDENTIAL_PATHS = [
  ...OPERATOR_CREDENTIAL_DIRECTORIES,
  ...OPERATOR_CREDENTIAL_FILES,
];
