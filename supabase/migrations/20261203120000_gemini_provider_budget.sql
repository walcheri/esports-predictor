-- Gemini stays disabled until a reviewer turns the budget row on. No deployment here.
ALTER TABLE public.provider_budget_policy DROP CONSTRAINT IF EXISTS provider_budget_policy_resource_check;
ALTER TABLE public.provider_budget_policy
  ADD CONSTRAINT provider_budget_policy_resource_check
  CHECK (resource IN ('groq','pandascore','grid','artemox','gemini'));
INSERT INTO public.provider_budget_policy(resource) VALUES ('gemini') ON CONFLICT DO NOTHING;
