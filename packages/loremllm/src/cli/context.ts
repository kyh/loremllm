export interface CliContext {
  cwd: string;
  write: (text: string) => void;
  signal: AbortSignal;
  /** This process's own by default. */
  env?: Record<string, string | undefined>;
}
