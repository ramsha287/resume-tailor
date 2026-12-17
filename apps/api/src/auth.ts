import { createClient } from "@supabase/supabase-js";
import type { Request, Response, NextFunction } from "express";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY;
export const supabase = url && key ? createClient(url, key) : null;

declare global { namespace Express { interface Request { userId?: string; userEmail?: string } } }
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!supabase || !token) return res.status(401).json({ error: "Sign in is required." });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return res.status(401).json({ error: "Invalid session." });
  req.userId = data.user.id;
  req.userEmail = data.user.email;
  next();
}

/** A request-scoped client preserves Supabase RLS when accessing user records. */
export function userClient(token: string) {
  if (!url || !key) throw new Error("Supabase is not configured.");
  return createClient(url, key, { global: { headers: { Authorization: `Bearer ${token}` } } });
}
