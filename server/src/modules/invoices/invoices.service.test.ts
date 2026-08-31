import express from "express";
import { InvoiceStatus, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app as realApp } from "../../app";
import { authenticate } from "../../middleware/auth.middleware";
import { prisma } from "../../config/prisma";
import { createTestUser, loginAs } from "../../../tests/factories";
import * as invoicesController from "./invoices.controller";

/**
 * App minima que expone las mismas rutas de escritura de facturas SIN
 * authorize(...ADMIN_ROLES) -- simula justo el escenario que senalo la
 * auditoria de seguridad: invoices.service.ts no tenia NINGUN chequeo de rol
 * propio, a diferencia de evidencias/documentos/vehiculos (que si tienen una
 * verificacion interna ademas de la de la ruta). Si algun dia se rompe o se
 * borra por error el authorize() de invoices.routes.ts, el service deberia
 * seguir siendo la ultima linea de defensa.
 */
function buildAppWithoutRouteGuard() {
  const testApp = express();
  testApp.use(express.json());
  testApp.patch("/invoices/:invoiceId/approve", authenticate, invoicesController.approve);
  testApp.patch("/invoices/:invoiceId/return", authenticate, invoicesController.returnInvoice);
  return testApp;
}

async function createInvoice(projectId: string, uploadedById: string) {
  return prisma.invoice.create({
    data: { projectId, uploadedById, fileUrl: "https://example.com/fake.pdf", filePublicId: "fake-public-id" },
  });
}

describe("invoices — chequeo de rol tambien dentro del service (defensa en profundidad)", () => {
  it("un SUPERVISOR no puede aprobar una factura ni si la ruta que lo expone no tiene authorize()", async () => {
    const manager = await createTestUser({ role: Role.ADMINISTRADOR });
    const project = await prisma.project.create({ data: { name: "P", createdById: manager.user.id } });
    const invoice = await createInvoice(project.id, manager.user.id);

    const { user: supervisor, password } = await createTestUser({ role: Role.SUPERVISOR });
    const session = await loginAs(realApp, supervisor.email, password);

    const bypassApp = buildAppWithoutRouteGuard();
    const res = await request(bypassApp)
      .patch(`/invoices/${invoice.id}/approve`)
      .set("Authorization", `Bearer ${session.accessToken}`);

    expect(res.status).toBe(403);

    const stillPending = await prisma.invoice.findUnique({ where: { id: invoice.id } });
    expect(stillPending?.status).toBe(InvoiceStatus.PENDIENTE_REVISION);
  });

  it("un TRABAJADOR_CAMPO no puede devolver una factura ni si la ruta que lo expone no tiene authorize()", async () => {
    const manager = await createTestUser({ role: Role.ADMINISTRADOR });
    const project = await prisma.project.create({ data: { name: "P", createdById: manager.user.id } });
    const invoice = await createInvoice(project.id, manager.user.id);

    const { user: worker, password } = await createTestUser({ role: Role.TRABAJADOR_CAMPO });
    const session = await loginAs(realApp, worker.email, password);

    const bypassApp = buildAppWithoutRouteGuard();
    const res = await request(bypassApp)
      .patch(`/invoices/${invoice.id}/return`)
      .set("Authorization", `Bearer ${session.accessToken}`)
      .send({ comment: "x" });

    expect(res.status).toBe(403);

    const stillPending = await prisma.invoice.findUnique({ where: { id: invoice.id } });
    expect(stillPending?.status).toBe(InvoiceStatus.PENDIENTE_REVISION);
  });

  it("control positivo: un ADMINISTRADOR SI puede aprobar via la app sin authorize() (el service no bloquea de mas)", async () => {
    const manager = await createTestUser({ role: Role.ADMINISTRADOR });
    const project = await prisma.project.create({ data: { name: "P", createdById: manager.user.id } });
    const invoice = await createInvoice(project.id, manager.user.id);
    const session = await loginAs(realApp, manager.user.email, manager.password);

    const bypassApp = buildAppWithoutRouteGuard();
    const res = await request(bypassApp)
      .patch(`/invoices/${invoice.id}/approve`)
      .set("Authorization", `Bearer ${session.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.invoice.status).toBe(InvoiceStatus.APROBADA);
  });
});
