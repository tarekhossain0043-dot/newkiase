import "server-only";

export interface AiAutomationEnvironmentStatus {
  eventPipeline: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  messenger: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  metaComments: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  whatsapp: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  instagramDm: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  linkedin: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  worker: {
    configured: boolean;
    missing: string[];
  };
  voice: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  messengerCalling: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
  whatsappCalling: {
    enabled: boolean;
    configured: boolean;
    missing: string[];
  };
}

function missingVariables(names: string[]): string[] {
  return names.filter((name) => !process.env[name]?.trim());
}

/** Returns booleans and missing variable names only; never returns secret values. */
export function getAiAutomationEnvironmentStatus(): AiAutomationEnvironmentStatus {
  const eventPipelineEnabled = process.env.AI_AUTOMATION_EVENT_PIPELINE_ENABLED === "true";
  const eventPipelineMissing = missingVariables([
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);
  const messengerEnabled = process.env.AI_AUTOMATION_MESSENGER_ENABLED === "true";
  const messengerMissing = missingVariables([
    "META_APP_SECRET",
    "META_PAGE_ACCESS_TOKEN",
    "META_VERIFY_TOKEN",
    "OPENAI_API_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const metaCommentsEnabled = process.env.AI_AUTOMATION_META_COMMENTS_ENABLED === "true";
  const metaCommentsMissing = missingVariables([
    "META_APP_SECRET",
    "META_VERIFY_TOKEN",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const whatsappEnabled = process.env.AI_AUTOMATION_WHATSAPP_ENABLED === "true";
  const whatsappMissing = missingVariables([
    "META_APP_SECRET",
    "WHATSAPP_VERIFY_TOKEN",
    "WHATSAPP_ACCESS_TOKEN",
    "WHATSAPP_PHONE_NUMBER_ID",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const instagramDmEnabled = process.env.AI_AUTOMATION_INSTAGRAM_DM_ENABLED === "true";
  const instagramDmMissing = missingVariables([
    "META_APP_SECRET",
    "META_VERIFY_TOKEN",
    "META_PAGE_ACCESS_TOKEN",
    "META_INSTAGRAM_ACCOUNT_ID",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const linkedinEnabled = process.env.AI_AUTOMATION_LINKEDIN_ENABLED === "true";
  const linkedinMissing = missingVariables([
    "LINKEDIN_CLIENT_ID",
    "LINKEDIN_CLIENT_SECRET",
    "LINKEDIN_ACCESS_TOKEN",
    "LINKEDIN_ORGANIZATION_ID",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const workerMissing = missingVariables([
    "AI_AUTOMATION_WORKER_SECRET",
    "OPENAI_API_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]);

  const voiceEnabled = process.env.AI_AUTOMATION_VOICE_ENABLED === "true";
  const voiceMissing = missingVariables([
    "TELEPHONY_PROVIDER",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_CALLER_ID",
    "NEXT_PUBLIC_SITE_URL",
  ]);
  if (process.env.TELEPHONY_PROVIDER !== "twilio") voiceMissing.push("TELEPHONY_PROVIDER=twilio");

  const messengerCallingEnabled = process.env.AI_AUTOMATION_MESSENGER_CALLING_ENABLED === "true";
  const messengerCallingMissing = missingVariables(["META_APP_SECRET", "META_PAGE_ACCESS_TOKEN", "META_VERIFY_TOKEN", "META_PAGE_ID"]);
  const whatsappCallingEnabled = process.env.AI_AUTOMATION_WHATSAPP_CALLING_ENABLED === "true";
  const whatsappCallingMissing = missingVariables(["META_APP_SECRET", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN"]);

  return {
    eventPipeline: {
      enabled: eventPipelineEnabled,
      configured: eventPipelineEnabled && eventPipelineMissing.length === 0,
      missing: eventPipelineEnabled ? eventPipelineMissing : [],
    },
    messenger: {
      enabled: messengerEnabled,
      configured: messengerEnabled && messengerMissing.length === 0,
      missing: messengerEnabled ? messengerMissing : [],
    },
    metaComments: {
      enabled: metaCommentsEnabled,
      configured: metaCommentsEnabled && metaCommentsMissing.length === 0,
      missing: metaCommentsEnabled ? metaCommentsMissing : [],
    },
    whatsapp: {
      enabled: whatsappEnabled,
      configured: whatsappEnabled && whatsappMissing.length === 0,
      missing: whatsappEnabled ? whatsappMissing : [],
    },
    instagramDm: {
      enabled: instagramDmEnabled,
      configured: instagramDmEnabled && instagramDmMissing.length === 0,
      missing: instagramDmEnabled ? instagramDmMissing : [],
    },
    linkedin: {
      enabled: linkedinEnabled,
      configured: linkedinEnabled && linkedinMissing.length === 0,
      missing: linkedinEnabled ? linkedinMissing : [],
    },
    worker: {
      configured: workerMissing.length === 0,
      missing: workerMissing,
    },
    voice: {
      enabled: voiceEnabled,
      configured: voiceEnabled && voiceMissing.length === 0,
      missing: voiceEnabled ? voiceMissing : [],
    },
    messengerCalling: {
      enabled: messengerCallingEnabled,
      configured: messengerCallingEnabled && messengerCallingMissing.length === 0,
      missing: messengerCallingEnabled ? messengerCallingMissing : [],
    },
    whatsappCalling: {
      enabled: whatsappCallingEnabled,
      configured: whatsappCallingEnabled && whatsappCallingMissing.length === 0,
      missing: whatsappCallingEnabled ? whatsappCallingMissing : [],
    },
  };
}
