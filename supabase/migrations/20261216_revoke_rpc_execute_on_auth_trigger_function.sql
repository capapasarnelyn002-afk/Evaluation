-- Security advisor: this SECURITY DEFINER trigger function must not be callable through /rest/v1/rpc.
-- Triggers do not need EXECUTE for anon/authenticated, so the account-creation trigger keeps working.
revoke execute on function public.create_application_profile() from public, anon, authenticated;
