import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Markdown } from "@/components/Markdown";
import { Confirm, Dialog, Empty, Marked, Menu, MenuItem, Segmented, Switch } from "@/components/ui";

describe("Markdown", () => {
  it("never turns file text into live markup", () => {
    const { container } = render(<Markdown text={'<script>alert(1)</script>\n\n[go](javascript:alert(1)) ![x](https://evil.example/p.png)\n\n**bold**'} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
  });
  it("turns citation numbers into buttons", async () => {
    const cite = vi.fn();
    render(<Markdown text="The limit is 40 decibels. [2]" cite={(n, k) => <button key={k} onClick={() => cite(n)}>{n}</button>} />);
    await userEvent.click(screen.getByRole("button", { name: "2" }));
    expect(cite).toHaveBeenCalledWith(2);
  });
});

describe("controls", () => {
  it("marks matching text", () => {
    const { container } = render(<Marked text="noise near homes" spans={[[0, 5]]} />);
    expect(container.querySelector("mark")).toHaveTextContent("noise");
  });
  it("switches and segments report state", async () => {
    const on = vi.fn(), pick = vi.fn();
    render(<><Switch on={false} onChange={on} label="History" /><Segmented label="View" value="a" onChange={pick} options={[{ value: "a", label: "List" }, { value: "b", label: "Grid" }]} /></>);
    const sw = screen.getByRole("switch", { name: "History" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    await userEvent.click(sw);
    expect(on).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("radio", { name: "Grid" }));
    expect(pick).toHaveBeenCalledWith("b");
  });
  it("menus work from the keyboard", async () => {
    const run = vi.fn();
    render(<Menu label="More" trigger={({ props }) => <button {...props}>More</button>}><MenuItem onSelect={() => {}}>First</MenuItem><MenuItem onSelect={run}>Second</MenuItem></Menu>);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    screen.getByRole("menuitem", { name: "First" }).focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(run).toHaveBeenCalled();
  });
  it("dialogs close on Escape and confirm runs once", async () => {
    const close = vi.fn(), ok = vi.fn();
    const { rerender } = render(<Dialog open onClose={close} title="Name">x</Dialog>);
    await userEvent.keyboard("{Escape}");
    expect(close).toHaveBeenCalled();
    rerender(<Confirm open onClose={close} title="Remove?" body="Files stay" action="Remove" onConfirm={ok} />);
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(ok).toHaveBeenCalledTimes(1);
  });
  it("empty states say what to do", () => {
    render(<Empty title="Nothing here" action={<button>Add a folder</button>}>Add one to begin.</Empty>);
    expect(screen.getByRole("button", { name: "Add a folder" })).toBeInTheDocument();
  });
});
