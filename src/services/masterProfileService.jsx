import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import masterProfile from "../data/masterProfile";

export async function getMasterProfile() {
  if(isBackendConfigured){const {data:{user},error}=await requireSupabase().auth.getUser();if(error)throw error;if(!user)throw Error("سجل الدخول أولاً");const row=await unwrap(requireSupabase().from("profiles").select("*").eq("id",user.id).single());const settings=await unwrap(requireSupabase().from("app_settings").select("value").eq("key","telegram_url"));return {...camelize(row),telegramUrl:settings[0]?.value||""};}

  return { ...masterProfile };
}

export async function updateMasterProfile(patch) {
  if(isBackendConfigured){const {data:{user},error}=await requireSupabase().auth.getUser();if(error)throw error;if(!user)throw Error("سجل الدخول أولاً");if(patch.email&&patch.email!==user.email){const {error:changeEmailError}=await requireSupabase().auth.updateUser({email:patch.email});if(changeEmailError)throw changeEmailError;}const allowed={name:"name",phone:"phone"};const changes=Object.fromEntries(Object.entries(patch).filter(([k])=>allowed[k]).map(([k,v])=>[allowed[k],v]));const row=await unwrap(requireSupabase().from("profiles").update(changes).eq("id",user.id).select().single());if(patch.telegramUrl!==undefined)await unwrap(requireSupabase().from("app_settings").upsert({key:"telegram_url",value:patch.telegramUrl}));return {...camelize(row),telegramUrl:patch.telegramUrl};}

  Object.assign(masterProfile, patch);

  return { ...masterProfile };
}
