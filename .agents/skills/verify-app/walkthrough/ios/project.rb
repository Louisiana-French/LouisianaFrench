# Makes a UI test project that drives an installed app by its bundle id: ruby project.rb <dir>
require 'xcodeproj'
dir = ARGV[0]
project = Xcodeproj::Project.new(File.join(dir, 'Walk.xcodeproj'))
target = project.new_target(:ui_test_bundle, 'Walk', :ios, '18.0')
target.add_file_references([project.main_group.new_file(File.join(dir, 'Walk.swift'))])
target.build_configurations.each do |c|
  c.build_settings.merge!('PRODUCT_BUNDLE_IDENTIFIER' => 'com.example.walk', 'GENERATE_INFOPLIST_FILE' => 'YES',
                          'SWIFT_VERSION' => '5.0', 'CODE_SIGN_STYLE' => 'Automatic', 'CODE_SIGN_IDENTITY' => '-',
                          'TARGETED_DEVICE_FAMILY' => '1,2')
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_test_target(target)
scheme.save_as(project.path, 'Walk', true)
