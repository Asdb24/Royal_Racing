export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { validateStartupEnv } = await import('./startup');
    validateStartupEnv();
  }
}
