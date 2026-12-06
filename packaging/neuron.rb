# The Homebrew cask for Neuron. `npm run release` copies it into the tap repo
# (startfromco/homebrew-neuron) as Casks/neuron.rb with this release's version and sha256.
cask "neuron" do
  version "0.0.0"
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"

  url "https://github.com/startfromco/neuron/releases/download/#{version}/Neuron-#{version}-arm64.zip"
  name "Neuron"
  desc "Local-first markdown notes app"
  homepage "https://github.com/startfromco/neuron"

  depends_on arch: :arm64

  app "Neuron.app"

  # Neuron is unsigned, so Gatekeeper would refuse to open it with the quarantine mark on.
  postflight do
    system_command "/usr/bin/xattr",
                   args: ["-dr", "com.apple.quarantine", "#{appdir}/Neuron.app"]
  end

  zap trash: "~/Library/Application Support/Neuron"
end
