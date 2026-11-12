/**
 * How the important buildings look, from free photographs of them (Wikimedia Commons;
 * `public/data/landmark-credits.json` says whose and under what licence): the facade
 * each is clad in (the engine's textures/facades) and a tint on it.
 *
 *   curtain     reflective blue-grey glass, silver mullions: the JW Marriott's and Amway Grand's towers, the arena's wall
 *   precast     cream precast with punched windows and a brown band: Plaza Towers, the Secchia Center
 *   terracotta  reeded terracotta panels and glass strips: the Kent County Courthouse
 *   sandstone   rough-faced red sandstone, arched windows: the Trust Building
 */
export const LOOKS = {
  'Amway Grand Hotel': { wall: 'curtain', tint: '#e6eef8' },
  'JW Marriott Grand Rapids': { wall: 'curtain', tint: '#dce8f4' },
  'Plaza Towers apartments': { wall: 'precast', tint: '#fbf3e4' },
  'Courtyard Grand Rapids Downtown': { wall: 'precast', tint: '#fbf3e4' },
  'Kent County Courthouse': { wall: 'terracotta', tint: '#ffffff' },
  'Trust Building': { wall: 'sandstone', tint: '#ffffff' },
  'Secchia Center': { wall: 'precast', tint: '#f6f0e4' },
  'Van Andel Arena': { wall: 'curtain', tint: '#f4f8ff' },
  'Grand Rapids Art Museum': { wall: 'curtain', tint: '#f0f6fc' },
  // The old Pantlind hotel, from the Rosa Parks photographs: dark red-brown brick over a pale limestone base.
  'Amway Grand Plaza': { wall: 'brick', tint: '#a6705c' },
  'The CWD Building': { wall: 'precast', tint: '#efe6d6' },
  'Calder Plaza Building': { wall: 'precast', tint: '#e8e2d6' },
};
