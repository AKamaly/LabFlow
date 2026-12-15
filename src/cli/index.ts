// The lf command line. Each subcommand is one entry in `commands`.
import { runAnalyze } from './analyze';
import { runTestCommand } from './test';
import { runMergeDriver, type Io } from './merge-driver';

export type Command = (args: string[], io: Io) => Promise<number>;

export const commands: Record<string, Command> = {
  'merge-driver': runMergeDriver,
  analyze: runAnalyze,
  test: runTestCommand,
};

export async function main(argv: string[], io: Io): Promise<number> {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h') {
    io.out(`Usage: lf <command> [args]\n\nCommands:\n${Object.keys(commands).map((c) => `  ${c}`).join('\n')}\n`);
    return name ? 0 : 1;
  }
  const cmd = commands[name];
  if (!cmd) {
    io.err(`Unknown command "${name}". Run lf --help.\n`);
    return 1;
  }
  return cmd(rest, io);
}
