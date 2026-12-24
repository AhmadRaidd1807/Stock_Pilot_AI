// Data contoh untuk Dashboard dan Persediaan yang belum tersambung ke database.
import { activities, movement, pos, products } from "./mock";
import { Activity, Movement, PO, Product } from "./types";
const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 150));
export const getProducts = (): Promise<Product[]> => wait(products);
export const getMovement = (): Promise<Movement[]> => wait(movement);
export const getActivities = (): Promise<Activity[]> => wait(activities);

export const getPOs = (): Promise<PO[]> => wait(pos);
