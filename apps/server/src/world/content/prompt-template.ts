export const invalidUserNameReference = /\{\{\s*user\s*\}\}/u;
export const userNameReferenceHint = '请使用 {{user.name}} 引用所选角色的姓名';

export function renderUserName(source: string, name: string): string {
  return source.replaceAll('{{user.name}}', () => name);
}
