import type { ItemId, LocationId } from "@oddsville/shared";
import { hourOf } from "./clock";
import { emit, type Context } from "./context";
import { findResident, type Resident } from "./state";

export const WAGE = { min: 5, max: 8 } as const;
export const RENT = 20;

export const ITEMS: Record<ItemId, { price: number; at: LocationId }> = {
  bread: { price: 4, at: "bakery" },
  coffee: { price: 3, at: "cafe" },
  pie: { price: 6, at: "market" },
};

const businessAt = (ctx: Context, location: LocationId) =>
  ctx.world.businesses.find((b) => b.location === location);

/** Returns why the shift cannot be worked, or null once it is done. */
export function work(ctx: Context, resident: Resident): string | null {
  const { id, workplace } = resident.persona;
  if (resident.location !== workplace) return "not at their workplace";
  const hour = hourOf(ctx.world.clock);
  if (resident.lastWorkHour === hour) return "already worked this hour";

  const earned = ctx.rng.int(WAGE.min, WAGE.max);
  resident.money += earned;
  resident.lastWorkHour = hour;
  emit(ctx, { type: "resident_worked", residentId: id, location: workplace, earned });

  const business = businessAt(ctx, workplace);
  // On a day the delivery did not come, the shift is paid but does not bring the opening closer.
  if (business && !business.open && business.staff.includes(id) && !ctx.world.shortages.includes(workplace)) {
    business.shifts += 1;
    if (business.shifts >= business.shiftsNeeded) {
      business.open = true;
      emit(ctx, { type: "business_status_changed", residentId: business.ownerId, open: true });
    }
  }
  return null;
}

export function buy(ctx: Context, resident: Resident, item: ItemId): string | null {
  const { price, at } = ITEMS[item];
  if (resident.location !== at) return `${item} is not sold here`;
  const business = businessAt(ctx, at);
  if (business && !business.open) return "the shop is not open";
  if (resident.money < price) return "not enough money";

  resident.money -= price;
  const owner = business && findResident(ctx.world, business.ownerId);
  if (owner) owner.money += price;
  emit(ctx, { type: "item_bought", residentId: resident.persona.id, item, price });
  return null;
}

export function chargeRent(ctx: Context): void {
  for (const resident of ctx.world.residents) {
    const amount = Math.min(resident.money, RENT);
    if (amount === 0) continue;
    resident.money -= amount;
    emit(ctx, { type: "rent_paid", residentId: resident.persona.id, amount });
  }
}
