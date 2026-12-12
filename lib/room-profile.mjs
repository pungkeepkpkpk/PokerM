export const profileDefaults = { sound: true, table: 'classic', chips: 'classic', avatar: 'spade' };
export const profileValues = {
  table: ['classic', 'midnight', 'wine'],
  chips: ['classic', 'contrast'],
  avatar: ['spade', 'heart', 'club', 'diamond'],
};
export function validProfile(value) {
  if (!value || typeof value.sound !== 'boolean') return false;
  return Object.entries(profileValues).every(([key, options]) => options.includes(value[key]));
}
export function selectProfile(value) {
  return { sound: value.sound, table: value.table, chips: value.chips, avatar: value.avatar };
}
