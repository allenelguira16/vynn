import { Portal, PropsWithChildren } from "vynn";

import { ButtonPageList } from "../components/button-page-list";
import { Template } from "../components/template";
import { name } from "../utils";

export default function LayoutPage(props: PropsWithChildren) {
  let el!: HTMLDivElement;

  return (
    <>
      <div class="flex min-h-screen">
        <nav class="sticky top-0 flex h-screen w-1/8 shrink-0">
          <ButtonPageList />
        </nav>
        <div class="min-w-0 flex-1 p-4">
          <div class="container mx-auto">
            <div class="flex flex-col gap-8" ref={el}>
              {props.children}
            </div>
          </div>
        </div>
      </div>
      <Portal mount={el}>
        <Template title="Portal">{name.firstName}</Template>
      </Portal>
    </>
  );
}
