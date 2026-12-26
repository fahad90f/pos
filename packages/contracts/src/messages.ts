import { z } from 'zod';

/** Plain wording for checks that do not carry their own message. Called once by the server and once by the web app. */
export function plainMessages() {
  z.config({
    customError: (i) => {
      switch (i.code) {
        case 'invalid_type': return i.input === undefined || i.input === null || i.input === '' ? 'Fill this in.' : i.expected === 'number' || i.expected === 'int' ? 'Enter a whole number.' : 'This value has the wrong form.';
        case 'too_small': return i.origin === 'array' ? 'Add at least one.' : i.origin === 'string' ? (Number(i.minimum) <= 1 ? 'Fill this in.' : `Use at least ${i.minimum} characters.`) : i.inclusive === false ? `Enter more than ${i.minimum}.` : `Enter ${i.minimum} or more.`;
        case 'too_big': return i.origin === 'array' ? `Use at most ${i.maximum}.` : i.origin === 'string' ? `Use at most ${i.maximum} characters.` : `Enter ${i.maximum} or less.`;
        case 'invalid_value': return 'Choose one of the listed values.';
        case 'unrecognized_keys': return 'This request has fields that are not known.';
        default: return undefined;
      }
    },
  });
}
