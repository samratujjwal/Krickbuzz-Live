import bcrypt from "bcryptjs";
import { config } from "./config.js";
import { User } from "./models.js";

async function ensureUser(name, email, password, role) {
  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) return existing;
  return User.create({
    name,
    email: email.toLowerCase(),
    passwordHash: await bcrypt.hash(password, 12),
    role
  });
}

export async function seedUsers() {
  await ensureUser("Match Admin", config.seed.adminEmail, config.seed.adminPassword, "admin");
  await ensureUser("Demo Fan", config.seed.fanEmail, config.seed.fanPassword, "fan");
}
