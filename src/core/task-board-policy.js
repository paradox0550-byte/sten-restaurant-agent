// Pure domain policy. Persistence must enforce the same limit atomically.
export const BOARD_MEMBER_LIMIT = 5;
export const TASK_STATUSES = Object.freeze(["new","in_progress","review","done"]);
const roles = new Set(["owner","editor","viewer"]);
export function validateBoardMembers(members) {
 if (!Array.isArray(members) || members.length < 1 || members.length > BOARD_MEMBER_LIMIT) throw new Error("На доске допускается от одного до пяти участников");
 const ids = new Set();
 for (const member of members) {
  if (typeof member?.actorId !== "string" || !member.actorId.trim() || !roles.has(member.role) || ids.has(member.actorId)) throw new Error("Некорректный участник доски");
  ids.add(member.actorId);
 }
 if (members.filter(m=>m.role==="owner").length!==1) throw new Error("У доски должен быть один владелец");
 return true;
}
export function requireBoardAccess(context,board,write=false) {
 if (!context?.tenantId || !context?.actorId || context.tenantId!==board?.tenantId) throw new Error("Доска недоступна");
 validateBoardMembers(board.members);
 const member=board.members.find(m=>m.actorId===context.actorId);
 if (!member || (write && member.role==="viewer")) throw new Error("Недостаточно прав");
 return member.role;
}
export function addBoardMember(context,board,member) {
 if(requireBoardAccess(context,board,true)!=="owner") throw new Error("Только владелец управляет участниками");
 const members=[...board.members,member];
 validateBoardMembers(members);
 return {...board,members};
}
export function moveBoardTask(context,board,task,status) {
 requireBoardAccess(context,board,true);
 if(task?.boardId!==board.id || task?.tenantId!==board.tenantId || !TASK_STATUSES.includes(status)) throw new Error("Некорректная задача или статус");
 return {...task,status};
}
