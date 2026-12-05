// Server-side check for a role's pages: signed out -> Home; wrong role -> that user's own home page.
import { redirect } from "next/navigation";
import { currentUser, HOME_FOR, type Role, type User } from "./auth";

export async function guardPage(...roles: Role[]): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/?signin=1");
  if (!roles.includes(user.role)) redirect(HOME_FOR[user.role]);
  return user;
}
