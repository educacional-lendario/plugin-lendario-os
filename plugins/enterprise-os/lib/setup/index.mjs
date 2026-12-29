import { EosError } from '../git.mjs';
import { cleanup_doctor_check, decline_cleanup, execute_cleanup, preview_cleanup, restore_cleanup } from './cleanup.mjs';
import { globals_cli, globals_doctor_check, sync_globals_on_session_start } from './globals.mjs';

const text = { type: 'string' };
const many = { type: 'string', multiple: true };

export async function setup(root, rest, parse) {
  const [sub, ...args] = rest;
  if (sub === 'cleanup') {
    const { values } = parse(args, {
      'dry-run': { type: 'boolean' },
      confirm: text,
      decline: text,
      judge: many,
      except: many,
      include: many,
      now: text,
    });
    if (values.confirm && values.decline) {
      throw new EosError('conflicting_arguments', 'Use apenas um entre --confirm e --decline.');
    }
    if (values.decline) {
      return decline_cleanup(root, values.decline, { nowOverride: values.now });
    }
    if (values.confirm) {
      return execute_cleanup(root, {
        planCode: values.confirm,
        exceptions: values.except || [],
        includes: values.include || [],
        nowOverride: values.now,
      });
    }
    return preview_cleanup(root, { rawJudgments: values.judge || [], nowOverride: values.now });
  }
  if (sub === 'restore') {
    const { positionals } = parse(args, {});
    return restore_cleanup(root, positionals[0]);
  }
  if (sub === 'globals') {
    return globals_cli(root, args, parse);
  }
  throw new EosError('unknown_command', 'Use eos setup cleanup, eos setup restore ou eos setup globals.', 'eos help');
}

export { cleanup_doctor_check, globals_doctor_check, sync_globals_on_session_start };
