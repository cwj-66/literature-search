import { forwardRef, useEffect, useImperativeHandle, useRef, type ButtonHTMLAttributes, type ReactNode, type RefObject } from "react";
import { CheckOutlined } from "@ant-design/icons";
import { enhanceGlass, type GlassOptions } from "./liquidGlass";

/** Makes the element in `ref` refract like liquid glass. It must contain a `.lg__warp` child. */
export function useGlass(ref: RefObject<HTMLElement | null>, options?: GlassOptions) {
  const key = JSON.stringify(options ?? {});
  useEffect(() => {
    if (!ref.current) return undefined;
    return enhanceGlass(ref.current, JSON.parse(key) as GlassOptions);
  }, [ref, key]);
}

/** The refraction and rim layers, for an existing element that becomes glass (add the `lg` class to it). */
export function GlassLayers() {
  return <><span className="lg__warp" aria-hidden="true" /><span className="lg__rim" aria-hidden="true" /></>;
}

type GlassButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "clear" | "accent"; glass?: GlassOptions; children: ReactNode };

/** Liquid glass button. `clear` is white glass; `accent` is the blue-tinted primary action. */
export const GlassButton = forwardRef<HTMLButtonElement, GlassButtonProps>(function GlassButton({ tone = "clear", className = "", glass, children, type = "button", ...props }, ref) {
  const node = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => node.current!);
  useGlass(node, glass);
  return <button ref={node} type={type} className={`lg lg--${tone} ${className}`.trim()} {...props}>
    <span className="lg__warp" aria-hidden="true" />
    <span className="lg__label">{children}</span>
    <span className="lg__rim" aria-hidden="true" />
  </button>;
});

/** Small, non-virtualised menus keep Ant's listbox, focus and keyboard handling. */
function GlassMenu({ children }: { children: ReactNode }) {
  const menu = useRef<HTMLDivElement>(null);
  useGlass(menu, { scale: 14, aberration: 0, blur: 16, elasticity: 0 });
  return <div ref={menu} className="glass-menu lg--sheet">
    <GlassLayers />
    {children}
  </div>;
}

export const glassMenuProps = {
  classNames: { popup: { root: "glass-popup" } },
  popupRender: (menu: ReactNode) => <GlassMenu>{menu}</GlassMenu>,
  menuItemSelectedIcon: <CheckOutlined aria-hidden />,
  virtual: false,
};
