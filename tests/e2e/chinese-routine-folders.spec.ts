import { expect, test } from "@playwright/test";

test.use({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });

test("Chinese sibling folders survive a reload and keep the legacy routine in place", async ({ page, request }) => {
  const companyResponse = await request.post("/api/companies", { data: { name: `LD folders ${Date.now()}` } });
  await expect(companyResponse).toBeOK();
  const company = await companyResponse.json();
  const root = `/api/companies/${company.id}`;
  const oldResponse = await request.post(`${root}/folders`, {
    data: { kind: "routine", name: "工作日任务", slug: "folder" },
  });
  await expect(oldResponse).toBeOK();
  const old = await oldResponse.json();
  const routine = await request.post(`${root}/routines`, {
    data: { title: "工作日例行检查", folderId: old.id },
  });
  await expect(routine).toBeOK();
  const routineId = (await routine.json()).id;
  await page.goto(`/${company.issuePrefix}/routines?groupBy=folder`);
  const rail = page.getByRole("navigation").filter({ has: page.getByTitle("新建文件夹") });
  const folder = (name: string) => rail.getByRole("button", { name, exact: true });
  await expect(folder("工作日任务")).toBeVisible();
  const submit = async (name: string) => {
    await rail.getByTitle("新建文件夹").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill(name);
    await dialog.getByRole("button", { name: "创建文件夹" }).click();
  };
  for (const name of ["运维任务", "周报归档"]) {
    await submit(name);
    await expect(folder(name)).toBeVisible();
  }
  await page.reload();
  for (const name of ["工作日任务", "运维任务", "周报归档"]) await expect(folder(name)).toBeVisible();
  await folder("周报归档").dblclick();
  await rail.getByRole("textbox").fill("月报归档");
  await rail.getByRole("textbox").press("Enter");
  await expect(folder("月报归档")).toBeVisible();
  await folder("工作日任务").click();
  await expect(page.getByText("工作日例行检查", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(folder("月报归档")).toBeVisible();
  await expect(page.getByText("工作日例行检查", { exact: true }).first()).toBeVisible();
  const saved = await request.get(`${root}/folders?kind=routine`);
  await expect(saved).toBeOK();
  expect((await saved.json()).folders).toContainEqual(expect.objectContaining({
    id: old.id, name: "工作日任务", slug: "folder", parentId: null, path: old.path, itemCount: 1,
  }));
  const originalRoutine = await request.get(`/api/routines/${routineId}`);
  await expect(originalRoutine).toBeOK();
  expect((await originalRoutine.json()).folderId).toBe(old.id);
  await submit("运维任务");
  await expect(page.getByText("同级文件夹已使用这个标识，请换一个名称。", { exact: true })).toBeVisible();
});
