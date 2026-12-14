// Bindings must be loaded server-side from authorized organization settings.
export function resolveTelegramChat({botId,chatId,bindings}){
 if(!/^\d{1,20}$/.test(String(botId))||!/^-[0-9]{1,20}$/.test(String(chatId))||!Array.isArray(bindings))return null;
 const matches=bindings.filter(b=>String(b.botId)===String(botId)&&String(b.chatId)===String(chatId)&&b.enabled===true&&b.verified===true);
 if(matches.length!==1)return null;
 const b=matches[0];
 if(!b.tenantId||!b.objectId||!b.connectionId)return null;
 return Object.freeze({tenantId:b.tenantId,objectId:b.objectId,connectionId:b.connectionId,chatId:String(chatId),analyze:b.analyze===true,publish:b.publish===true});
}
