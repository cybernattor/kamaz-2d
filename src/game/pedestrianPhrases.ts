import type { VehicleCategory } from '../types';

// What passers-by say depends on what they see: a walker, a car or a truck.

const GREETINGS = ['Привет!', 'Хороший денёк!'];
const TO_WALKER = ['Здравствуйте!', 'Гуляете?', 'Не подскажете, который час?'];
const TO_DRIVER = ['Эй, осторожнее на поворотах!', 'Смотри на светофор!', 'Уступаю дорогу!', 'Хорошая машина!'];
const TO_TRUCKER = ['Привет, КАМАЗист!', 'Вот это мощный тягач!', 'Красивый КАМАЗ!', 'Удачи на маршруте!'];
const KNOCKED_DOWN = ['Ай!', 'Осторожно!', 'Куда летишь?!', 'Смотри на дорогу!'];

const isKamaz = (vehicle: VehicleCategory) => vehicle.startsWith('kamaz');

/** Lines a pedestrian may say to the player; `ride` is null when on foot. */
export function greetingPhrases(ride: VehicleCategory | null): string[] {
  if (ride === null) return [...GREETINGS, ...TO_WALKER];
  return [...GREETINGS, ...TO_DRIVER, ...(isKamaz(ride) ? TO_TRUCKER : [])];
}

/** Lines shouted by someone just knocked down by `vehicle`. */
export function knockdownPhrases(vehicle: VehicleCategory): string[] {
  return isKamaz(vehicle) ? [...KNOCKED_DOWN, 'Вот это КАМАЗ!'] : KNOCKED_DOWN;
}
