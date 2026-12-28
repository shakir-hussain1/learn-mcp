import pg from "pg";

export type QueryResult<T extends pg.QueryResultRow = pg.QueryResultRow> =
  pg.QueryResult<T>;

// Runs a callback with a fresh node-postgres Client per request.
// Always attaches an 'error' listener so a dropped connection is logged
// instead of crashing the Worker request as an unhandled error.
export async function withPgClient<T>(
  connectionString: string,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString });
  client.on("error", (err) => {
    console.error("Postgres client error:", err.message);
  });

  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch((err: unknown) => {
      console.error("Postgres close error:", err);
    });
  }
}
