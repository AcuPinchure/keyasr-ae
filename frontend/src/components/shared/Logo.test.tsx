import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Logo } from "./Logo";

describe("<Logo>", () => {
  it("shows AcuPinchure Edition", () => {
    render(<Logo />);
    expect(screen.getByRole("img", { name: "KEYLM" })).toBeInTheDocument();
    const edition = screen.getByText("AcuPinchure Edition");
    expect(edition).toHaveClass("text-text-secondary");
  });
});
