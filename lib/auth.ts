import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { dbConnect } from "./db";
import { User } from "./models";
import { logAudit } from "./audit";
import { verifyRecaptcha } from "./recaptcha";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name: string;
      globalRole: "ADMIN" | "USER";
      mustChangePassword: boolean;
    };
  }
  interface User {
    globalRole?: "ADMIN" | "USER";
    mustChangePassword?: boolean;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 }, // 12h
  pages: { signIn: "/login" },
  trustHost: true,
  providers: [
    Credentials({
      name: "Email & password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        recaptchaToken: { label: "Recaptcha", type: "text" },
      },
      async authorize(credentials) {
        const email = String(credentials?.email ?? "").toLowerCase().trim();
        const password = String(credentials?.password ?? "");
        const recaptchaToken = String(credentials?.recaptchaToken ?? "");
        if (!email || !password) return null;

        const humanCheck = await verifyRecaptcha(recaptchaToken);
        if (!humanCheck) {
          await logAudit({
            actorName: email, action: "auth.recaptcha_failed", entity: "auth",
            summary: `reCAPTCHA verification failed for ${email}`,
          });
          return null;
        }

        await dbConnect();
        const user = await User.findOne({ email });
        if (!user || user.status !== "active") return null;
        const ok = await bcrypt.compare(password, user.passwordHash);
        if (!ok) {
          await logAudit({
            actorName: email, action: "auth.login_failed", entity: "auth",
            summary: `Failed login attempt for ${email}`,
          });
          return null;
        }
        user.lastLoginAt = new Date();
        await user.save();
        await logAudit({
          actorId: user._id, actorName: user.name, action: "auth.login",
          entity: "auth", summary: `${user.name} signed in`,
        });
        return {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          globalRole: user.globalRole,
          mustChangePassword: user.mustChangePassword,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.uid = user.id;
        token.globalRole = user.globalRole;
        token.mustChangePassword = user.mustChangePassword;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.uid as string;
        session.user.globalRole = (token.globalRole as "ADMIN" | "USER") ?? "USER";
        session.user.mustChangePassword = Boolean(token.mustChangePassword);
      }
      return session;
    },
  },
});
