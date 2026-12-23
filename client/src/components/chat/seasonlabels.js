import { tk } from '../../i18n.jsx';
import { Blossom, Firework, Heart, Lantern, Leaf, Pumpkin, Snowflake } from '../ui/icons.jsx';

export const SEASON_ICONS = {
  newyear: Firework, valentines: Heart, lunar: Lantern, spring: Blossom, halloween: Pumpkin, autumn: Leaf, december: Snowflake
};

export const SEASON_NAMES = {
  newyear: tk('New Year'), valentines: tk('Valentine’s Day'), lunar: tk('Lunar New Year'), spring: tk('Spring'),
  halloween: tk('Halloween'), autumn: tk('Autumn'), december: tk('December')
};

export const SEASON_NOTES = {
  newyear: tk('Fireworks over the snow, with a big finish at midnight'),
  valentines: tk('Paper hearts'),
  lunar: tk('Floating lanterns'),
  spring: tk('Cherry petals'),
  halloween: tk('Low fog, a cobweb and a spider'),
  autumn: tk('Falling leaves'),
  december: tk('Snow to roll into snowballs')
};

export const HOLIDAY_GREETINGS = {
  newyear: tk('Happy New Year'), valentines: tk('Happy Valentine’s Day'), lunar: tk('Happy Lunar New Year'),
  halloween: tk('Happy Halloween'), december: tk('Happy holidays')
};