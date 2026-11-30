import { RootProvider } from "fumadocs-ui/provider/next";

const Layout = (props: LayoutProps<"/">) => (
  <RootProvider theme={{ enabled: false }}>{props.children}</RootProvider>
);

export default Layout;
