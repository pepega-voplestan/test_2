/**
 * «Администрация»: the account that sends system notices (wheel claim updates), so every
 * notification has a real sender. Created by migration 20261202141141_add_campaigns. Nobody can
 * log in to it, and it is left out of user search and mention autocomplete.
 * The id is mirrored in workers/src/helpers/system-user.ts.
 */
export const SYSTEM_USER_ID = "00000000-0000-4000-8000-000000000001";
