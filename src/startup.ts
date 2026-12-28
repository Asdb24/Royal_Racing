import { env } from './env';

export function validateStartupEnv(): void {
  try {
    env();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Startup failed: ${message}`);
    process.exit(1);
  }
}
