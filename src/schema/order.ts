import { z } from "zod";

export const orderItemSchema = z.object({
  menuItemId: z.string().min(1),
  quantity: z.number().int().min(1).max(20),
  modifierIds: z.array(z.string().min(1)).max(20).default([]),
  note: z.string().max(200).optional(),
});

export const submitOrderSchema = z.object({
  items: z.array(orderItemSchema).min(1).max(25),
  pickupName: z.string().min(1).max(100),
  customerPhone: z.string().max(20).optional(),
});

export type OrderItemInput = z.infer<typeof orderItemSchema>;
export type SubmitOrderInput = z.infer<typeof submitOrderSchema>;
