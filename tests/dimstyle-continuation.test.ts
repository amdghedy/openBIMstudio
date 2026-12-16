/**
 * -DIMSTYLE typed in pieces.
 *
 * The documented form is one line, but typing at speed splits it: "DIMSTYLE"
 * arrives alone (which opens the manager) and "SET ISO-25 ARROW DOT" arrives
 * after it, where it used to be an unknown command. These cases pin the prompt
 * that reassembles the pieces, and - just as important - that it releases any
 * line that is really the next command instead of eating it.
 */
import { dimStyleArgsStep, stepDimStyle, type DimStyleFacts } from '../src/modules/cad-viewer/dimstyle-continuation';

let pass = 0;
let fail = 0;
function t(name: string, fn: () => void) {
  try { fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e as Error).message); }
}
function eq(actual: unknown, expected: unknown, what: string) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}

const COMMANDS = ['LINE', 'ERASE', 'ZOOM', 'DIMSTYLE', 'DIMUPDATE', 'SETVAR', 'ARC'];
const STYLES = ['ISO-25', 'Standard', 'ARCH'];
const facts: DimStyleFacts = {
  isCommand: (token) => COMMANDS.includes(token.trim().toUpperCase()),
  hasStyle: (name) => STYLES.some((s) => s.toLowerCase() === name.trim().toLowerCase()),
};

t('the whole line in one go still runs as before', () => {
  eq(stepDimStyle([], 'SET ISO-25 ARROW DOT', facts), { kind: 'run', args: ['SET', 'ISO-25', 'ARROW', 'DOT'] }, 'one-line SET');
  eq(stepDimStyle([], '?', facts), { kind: 'run', args: ['?'] }, 'list');
  eq(stepDimStyle([], 'ISO-25', facts), { kind: 'run', args: ['ISO-25'] }, 'make current');
});

t('the split the user actually hits works: DIMSTYLE, then the arguments', () => {
  // Bare DIMSTYLE opened the manager and armed the prompt with nothing owed.
  eq(stepDimStyle([], 'SET ISO-25 ARROW DOT', facts), { kind: 'run', args: ['SET', 'ISO-25', 'ARROW', 'DOT'] }, 'tail after bare DIMSTYLE');
  eq(stepDimStyle([], '?', facts), { kind: 'run', args: ['?'] }, '? after bare DIMSTYLE');
  eq(stepDimStyle([], 'ISO-25', facts), { kind: 'run', args: ['ISO-25'] }, 'style name after bare DIMSTYLE');
});

t('a split inside the argument list keeps asking for what is missing', () => {
  eq(stepDimStyle([], 'SET ISO-25', facts),
    { kind: 'owe', args: ['SET', 'ISO-25'], prompt: 'DIMSTYLE SET ISO-25: <field> <value>:' }, 'style only');
  eq(stepDimStyle(['SET', 'ISO-25'], 'ARROW DOT', facts),
    { kind: 'run', args: ['SET', 'ISO-25', 'ARROW', 'DOT'] }, 'field and value arrive together');
  eq(stepDimStyle(['SET'], 'ISO-25 ARROW', facts),
    { kind: 'owe', args: ['SET', 'ISO-25', 'ARROW'], prompt: 'DIMSTYLE SET ISO-25: <value>:' }, 'value still owed');
  eq(stepDimStyle(['SET', 'ISO-25', 'ARROW'], 'DOT', facts),
    { kind: 'run', args: ['SET', 'ISO-25', 'ARROW', 'DOT'] }, 'value alone completes it');
  eq(stepDimStyle([], 'SET', facts).kind, 'owe', 'bare SET asks for style, field and value');
});

t('a line that is really the next command is released, never eaten', () => {
  // "DIMSTYLE ?" is released too: the dispatcher runs it as DIMSTYLE with its
  // own argument, which lists the styles either way.
  for (const line of ['LINE', 'ERASE', 'ZOOM E', 'DIMSTYLE ?', 'ARC']) {
    eq(stepDimStyle([], line, facts).kind, 'idle', `${line} with nothing owed`);
    eq(stepDimStyle(['SET', 'ISO-25'], line, facts).kind, 'idle', `${line} with the prompt open`);
  }
});

t('an unknown word is not claimed as a style name', () => {
  eq(stepDimStyle([], 'FROBNICATE', facts), { kind: 'idle' }, 'unknown token');
  eq(stepDimStyle([], 'ISO-25 EXTRA', facts), { kind: 'idle' }, 'two tokens are not a style name');
});

t('a pasted block cannot be swallowed past the argument guard', () => {
  const long = ['SET', ...Array.from({ length: 20 }, (_, i) => `t${i}`)];
  eq(stepDimStyle(['SET', 'ISO-25', 'ARROW'], long.join(' '), facts), { kind: 'idle' }, 'over the guard');
});

t('dimStyleArgsStep alone decides complete versus owed', () => {
  eq(dimStyleArgsStep(['?']), { kind: 'run', args: ['?'] }, '? is complete');
  eq(dimStyleArgsStep(['ISO-25']), { kind: 'run', args: ['ISO-25'] }, 'a name is complete');
  eq(dimStyleArgsStep(['SET', 'ISO-25', 'ARROW', 'DOT']).kind, 'run', 'a full SET is complete');
  eq(dimStyleArgsStep(['SET']).kind, 'owe', 'SET alone is owed');
  eq(dimStyleArgsStep(['SET', 'ISO-25', 'ARROW']).kind, 'owe', 'SET without a value is owed');
});

console.log(`dimstyle-continuation: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
