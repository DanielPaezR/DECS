import { Feature, InvoiceStatus, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../app";
import { prisma } from "../../config/prisma";
import { authHeader, createAndLoginUser, createTestProject, grantFeature } from "../../../tests/factories";

// approve/return son PATCH sin archivo -> se puede probar el ciclo completo
// sin tocar Cloudinary. La factura de partida se crea directo via Prisma
// (no via POST /invoices, que si sube un archivo real).
async function createInvoice(projectId: string, uploadedById: string) {
  return prisma.invoice.create({
    data: {
      projectId,
      uploadedById,
      fileUrl: "https://example.com/fake.pdf",
      filePublicId: "fake-public-id",
    },
  });
}

describe("invoices — ciclo de revision", () => {
  it("PENDIENTE_REVISION -> APROBADA, y una segunda aprobacion rechaza (transicion invalida)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const invoice = await createInvoice(project.id, manager.user.id);

    const approveRes = await request(app)
      .patch(`/api/invoices/${invoice.id}/approve`)
      .set(...authHeader(manager.accessToken));
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.invoice.status).toBe(InvoiceStatus.APROBADA);

    const secondApprove = await request(app)
      .patch(`/api/invoices/${invoice.id}/approve`)
      .set(...authHeader(manager.accessToken));
    expect(secondApprove.status).toBe(403);
    expect(secondApprove.body.errorCode).toBe("INVALID_INVOICE_TRANSITION");
  });

  it("PENDIENTE_REVISION -> DEVUELTA con comentario, y no se puede volver a devolver", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const invoice = await createInvoice(project.id, manager.user.id);

    const returnRes = await request(app)
      .patch(`/api/invoices/${invoice.id}/return`)
      .set(...authHeader(manager.accessToken))
      .send({ comment: "Falta el detalle de materiales" });
    expect(returnRes.status).toBe(200);
    expect(returnRes.body.invoice.status).toBe(InvoiceStatus.DEVUELTA);
    expect(returnRes.body.invoice.reviewComment).toBe("Falta el detalle de materiales");

    const secondReturn = await request(app)
      .patch(`/api/invoices/${invoice.id}/return`)
      .set(...authHeader(manager.accessToken))
      .send({ comment: "otra vez" });
    expect(secondReturn.status).toBe(403);
    expect(secondReturn.body.errorCode).toBe("INVALID_INVOICE_TRANSITION");
  });

  it("no se puede aprobar una factura ya DEVUELTA sin resubirla primero", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const invoice = await createInvoice(project.id, manager.user.id);

    await request(app)
      .patch(`/api/invoices/${invoice.id}/return`)
      .set(...authHeader(manager.accessToken))
      .send({ comment: "corregir" });

    const approveAfterReturn = await request(app)
      .patch(`/api/invoices/${invoice.id}/approve`)
      .set(...authHeader(manager.accessToken));
    expect(approveAfterReturn.status).toBe(403);
    expect(approveAfterReturn.body.errorCode).toBe("INVALID_INVOICE_TRANSITION");
  });
});

describe("invoices — fileUrl servida como URL firmada con expiración (access_mode: authenticated)", () => {
  it("el listado devuelve fileUrl firmada (con token), no la URL cruda guardada en base", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    await createInvoice(project.id, manager.user.id);

    const res = await request(app).get("/api/invoices").set(...authHeader(manager.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.invoices).toHaveLength(1);
    expect(res.body.invoices[0].fileUrl).toContain("__cld_token__=");
    expect(res.body.invoices[0].fileUrl).not.toBe("https://example.com/fake.pdf");
  });

  it("aprobar una factura tambien devuelve fileUrl ya firmada en la respuesta", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const invoice = await createInvoice(project.id, manager.user.id);

    const res = await request(app)
      .patch(`/api/invoices/${invoice.id}/approve`)
      .set(...authHeader(manager.accessToken));

    expect(res.status).toBe(200);
    expect(res.body.invoice.fileUrl).toContain("__cld_token__=");
  });
});

// El default de ROLE_FEATURE_DEFAULTS para SUPERVISOR es FACTURAS: false
// (permissions.service.ts) — sin habilitarla explicito (como haria un
// GERENTE via /permissions), requireFeature(Feature.FACTURAS) ya bloquea
// TODO /api/invoices/* para un Supervisor, y ninguno de los tests de abajo
// estaria probando lo que dice probar (que authorize(ADMIN_ROLES) bloquea
// escritura, no la seccion en si). Por eso cada test le otorga la seccion
// primero, igual que lo haria un Gerente real. La ruta ya NO es el unico
// punto de enforcement de escritura -- invoices.service.ts tambien valida el
// rol (ver invoices.service.test.ts), esto sigue probando el comportamiento
// end-to-end via HTTP.
describe("invoices — el contenido real del archivo debe coincidir con el Content-Type declarado", () => {
  it("rechaza un HTML con script disfrazado de application/pdf (raw en Cloudinary, sin sanitizar)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });

    const res = await request(app)
      .post("/api/invoices")
      .set(...authHeader(manager.accessToken))
      .field("projectId", project.id)
      .attach("file", Buffer.from("<html><script>alert(document.cookie)</script></html>"), {
        filename: "factura.pdf",
        contentType: "application/pdf",
      });

    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe("UNSUPPORTED_FILE_TYPE");

    const invoiceCount = await prisma.invoice.count({ where: { projectId: project.id } });
    expect(invoiceCount).toBe(0);
  });
});

describe("invoices — SUPERVISOR con la seccion habilitada queda en solo lectura", () => {
  it("SUPERVISOR recibe 403 al intentar subir una factura", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    await grantFeature(supervisor.user.id, Feature.FACTURAS, manager.user.id);

    const res = await request(app)
      .post("/api/invoices")
      .set(...authHeader(supervisor.accessToken))
      .field("projectId", project.id);

    expect(res.status).toBe(403);
  });

  it("SUPERVISOR recibe 403 al intentar aprobar", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const invoice = await createInvoice(project.id, manager.user.id);
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    await grantFeature(supervisor.user.id, Feature.FACTURAS, manager.user.id);

    const res = await request(app)
      .patch(`/api/invoices/${invoice.id}/approve`)
      .set(...authHeader(supervisor.accessToken));
    expect(res.status).toBe(403);
  });

  it("SUPERVISOR recibe 403 al intentar devolver", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const invoice = await createInvoice(project.id, manager.user.id);
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    await grantFeature(supervisor.user.id, Feature.FACTURAS, manager.user.id);

    const res = await request(app)
      .patch(`/api/invoices/${invoice.id}/return`)
      .set(...authHeader(supervisor.accessToken))
      .send({ comment: "x" });
    expect(res.status).toBe(403);
  });

  it("SUPERVISOR recibe 403 al intentar resubir (rechazado en authorize(), antes de necesitar un archivo)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    const invoice = await createInvoice(project.id, manager.user.id);
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    await grantFeature(supervisor.user.id, Feature.FACTURAS, manager.user.id);

    const res = await request(app)
      .patch(`/api/invoices/${invoice.id}/resubmit`)
      .set(...authHeader(supervisor.accessToken));
    expect(res.status).toBe(403);
  });

  it("SUPERVISOR SI puede listar (solo lectura, una vez habilitada la seccion)", async () => {
    const manager = await createAndLoginUser(app, { role: Role.ADMINISTRADOR });
    const project = await createTestProject({ createdById: manager.user.id });
    await createInvoice(project.id, manager.user.id);
    const supervisor = await createAndLoginUser(app, { role: Role.SUPERVISOR });
    await grantFeature(supervisor.user.id, Feature.FACTURAS, manager.user.id);

    const res = await request(app).get("/api/invoices").set(...authHeader(supervisor.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.invoices.length).toBeGreaterThan(0);
  });
});
