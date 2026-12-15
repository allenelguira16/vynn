import { installRuntimeIntegrations } from "../reactivity/install-integrations";

installRuntimeIntegrations();
export { $attr } from "./$attr";
export { $cache } from "./$cache";
export { $cmpnt } from "./$cmpnt";
export { $children } from "./render-slot";
export { $for } from "./$for";
export { $if } from "./$if";
export { $append, $insert, $insertBatch } from "./$insert";
export { $text } from "./$text";
export { $on } from "./$on";
export { $spread } from "./$spread";
export { $scope } from "./$scope";
export { $child, $finishTemplate, $sibling, $staticTemplate, $template } from "./$template";
