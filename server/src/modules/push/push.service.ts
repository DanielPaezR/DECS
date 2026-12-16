import { prisma } from "../../config/prisma";
import { sendPushToUser } from "../../utils/push";
import type { SubscribeInput } from "./push.validators";

export async function subscribe(userId: string, input: SubscribeInput) {
  return prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    update: { userId, p256dh: input.keys.p256dh, auth: input.keys.auth },
    create: {
      userId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
    },
  });
}

/** Notificacion de prueba a todos los dispositivos del usuario, para que
 * compruebe desde Perfil si le llegan. Devuelve en cuantos esta registrado. */
export async function sendTestPush(userId: string): Promise<number> {
  const devices = await prisma.pushSubscription.count({ where: { userId } });
  if (devices > 0) {
    await sendPushToUser(userId, {
      title: "DECS: notificación de prueba",
      body: "Si ves esto, las notificaciones funcionan en este dispositivo.",
      url: "/profile",
    });
  }
  return devices;
}
