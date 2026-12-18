// Forgot the password? Run `npm run owner:reset` on the machine running the app.
// It removes the sign-in (email and password hash) and signs out every browser; tasks,
// connections and your user stay. Then open /setup to choose a new email and password.
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const [owners, sessions] = await Promise.all([db.owner.deleteMany({}), db.authSession.deleteMany({})]);
  console.log(`Removed ${owners.count} sign-in and ${sessions.count} session(s). Open /setup to create the account again.`);
}

main().finally(() => db.$disconnect());
