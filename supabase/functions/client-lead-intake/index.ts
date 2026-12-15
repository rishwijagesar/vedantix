import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { createClientLeadIntakeHandler } from "../_shared/client-lead-intake-handler.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const db =
  supabaseUrl && serviceRole
    ? createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } })
    : null;

Deno.serve(
  createClientLeadIntakeHandler(async (key, lead) => {
    if (!db) throw new Error("Server niet geconfigureerd");
    const { data, error } = await db.rpc("client_lead_intake", { p_key: key, p_lead: lead });
    if (error) throw error;
    return data;
  }),
);
